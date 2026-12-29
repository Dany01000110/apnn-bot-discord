import {
  Client, DiscordAPIError, Events, MessageFlags, RESTJSONErrorCodes, Routes, type APIGuildMember, type BaseInteraction, type Interaction,
} from "discord.js";
import { setTimeout as attendre } from "node:timers/promises";
import { composer, envoyer } from "./alertes.ts";
import { chargerFlux, composerArticle, suivreBlog } from "./blog.ts";
import { creerCommandes } from "./commandes/index.ts";
import { composerMaintenance } from "./commandes/maintenance.ts";
import { lireBureau, lireDestination, lireTickets, obligatoire, type Destination } from "./config.ts";
import { verifierEquipe } from "./droits.ts";
import { chargerEtat } from "./etat.ts";
import { journaliserErreur } from "./journal.ts";
import { creerLimite } from "./limite.ts";
import { GestionMaintenance } from "./maintenance.ts";
import {
  charger, chargerArticles, chargerMaintenance, chargerStatut, chargerTickets,
  enregistrer, enregistrerArticles, enregistrerMaintenance, enregistrerStatut, enregistrerTickets,
} from "./memoire.ts";
import { creerSalonTickets } from "./salon-tickets.ts";
import { MessageStatut } from "./statut.ts";
import { surveiller } from "./surveillance.ts";
import { GestionTickets } from "./tickets.ts";

const jeton = obligatoire("DISCORD_TOKEN");
const serveur = obligatoire("DISCORD_GUILD_ID");
const destination = lireDestination("ALERT");
const blog = lireDestination("BLOG");
const bureau = lireBureau(destination);
const reglagesTickets = lireTickets();
const FICHIER_SUIVI = "donnees/incidents.json";
const FICHIER_BLOG = "donnees/blog.json";
const FICHIER_MAINTENANCE = "donnees/maintenance.json";
const FICHIER_STATUT = "donnees/statut.json";
const FICHIER_TICKETS = "donnees/tickets.json";
const ENTRETIEN_TICKETS_MS = 3600_000;
const autoriser = creerLimite(3000);

// Aucun intent : le bot ne reçoit ni les messages, ni la liste des membres
const client = new Client({ intents: [], allowedMentions: { parse: [] } });

const gestion = new GestionMaintenance(await chargerMaintenance(FICHIER_MAINTENANCE), {
  publier: async (annonce) => {
    if (destination) await envoyer(client.rest, destination, composerMaintenance(annonce));
  },
  enregistrer: (m) => enregistrerMaintenance(FICHIER_MAINTENANCE, m),
});

// Les rôles sont demandés à l'API : sans intent, discord.js ne connaît pas ceux du serveur. En cas d'erreur, l'accès est refusé.
async function aLeRole({ guildId, user }: BaseInteraction, role: string): Promise<boolean> {
  if (guildId !== serveur) return false;
  const membre = await client.rest.get(Routes.guildMember(serveur, user.id)) as APIGuildMember;
  return membre.roles.includes(role);
}

const tickets = reglagesTickets && new GestionTickets(
  await chargerTickets(FICHIER_TICKETS),
  creerSalonTickets(client.rest, reglagesTickets.salon),
  (registre) => enregistrerTickets(FICHIER_TICKETS, registre),
);

const commandes = creerCommandes({
  gestion,
  estDuBureau: bureau ? (interaction) => aLeRole(interaction, bureau) : undefined,
  ticket: tickets && reglagesTickets ? {
    gestion: tickets,
    equipe: reglagesTickets.equipe,
    estDeLEquipe: (interaction) => aLeRole(interaction, reglagesTickets.equipe),
    publierPanneau: async (message) => { await envoyer(client.rest, reglagesTickets, message); },
    actualiserPanneau: async (id, body) => { await client.rest.patch(Routes.channelMessage(reglagesTickets.salon, id), { body }); },
  } : undefined,
});

client.once(Events.ClientReady, async (pret) => {
  try {
    await pret.application.commands.set([...commandes.values()].map((c) => c.definition), serveur);
    console.log(`Bot prêt, ${commandes.size} commandes installées.`);
  } catch (erreur) {
    journaliserErreur("Installation des commandes (le bot est-il invité sur DISCORD_GUILD_ID ?)", erreur);
    await arreter(1);
  }
  await Promise.all([demarrerAlertes(), demarrerBlog(), demarrerTickets()]);
});

// Une mauvaise configuration doit se voir au démarrage, pas le jour de la panne
async function verifierSalon({ salon }: Destination, nom: string): Promise<void> {
  try {
    await client.rest.get(Routes.channel(salon));
  } catch (erreur) {
    journaliserErreur(`Salon ${nom} inaccessible, l'envoi sera tout de même tenté`, erreur);
  }
}

async function demarrerBlog(): Promise<void> {
  if (!blog) {
    console.log("Annonces du blog désactivées : DISCORD_BLOG_CHANNEL_ID n'est pas défini.");
    return;
  }
  await verifierSalon(blog, "du blog");
  const vus = await chargerArticles(FICHIER_BLOG);
  console.log("Annonces du blog activées.");
  await suivreBlog(vus, {
    chargerFlux,
    publier: async (article) => { await envoyer(client.rest, blog, composerArticle(article, blog.role)); },
    enregistrer: (v) => enregistrerArticles(FICHIER_BLOG, v),
  });
}

async function demarrerTickets(): Promise<void> {
  if (!tickets || !reglagesTickets) {
    console.log("Tickets désactivés : DISCORD_TICKET_CHANNEL_ID n'est pas défini.");
    return;
  }
  await verifierSalon(reglagesTickets, "des tickets");
  try {
    for (const probleme of await verifierEquipe(client.rest, serveur, reglagesTickets)) console.error(`Tickets, à corriger : ${probleme}`);
  } catch (erreur) {
    journaliserErreur("Vérification des droits de l'équipe", erreur);
  }
  console.log("Tickets activés.");
  for (;;) {
    await tickets.entretenir();
    await attendre(ENTRETIEN_TICKETS_MS);
  }
}

async function demarrerAlertes(): Promise<void> {
  if (!destination) {
    console.log("Alertes désactivées : DISCORD_ALERT_CHANNEL_ID n'est pas défini.");
    return;
  }
  await verifierSalon(destination, "des alertes");
  const suivi = await charger(FICHIER_SUIVI);
  const statut = new MessageStatut(await chargerStatut(FICHIER_STATUT), destination.salon, {
    publier: (message) => envoyer(client.rest, destination, message),
    modifier: async (id, body) => {
      try {
        await client.rest.patch(Routes.channelMessage(destination.salon, id), { body });
        return true;
      } catch (erreur) {
        if (erreur instanceof DiscordAPIError && erreur.code === RESTJSONErrorCodes.UnknownMessage) return false;
        throw erreur;
      }
    },
    enregistrer: (emplacement) => enregistrerStatut(FICHIER_STATUT, emplacement),
  });
  console.log("Alertes activées.");
  await surveiller(suivi, {
    chargerEtat,
    annoncer: async (alerte, etat) => { await envoyer(client.rest, destination, composer(alerte, etat, destination.role)); },
    enregistrer: (s) => enregistrer(FICHIER_SUIVI, s),
    maintenance: gestion,
  }, (etat) => statut.actualiser(etat, gestion.active()));
}

async function traiter(interaction: Interaction): Promise<void> {
  if (interaction.isChatInputCommand()) {
    const commande = commandes.get(interaction.commandName);
    if (!commande) return;
    if (!autoriser(interaction.user.id)) {
      await interaction.reply({ content: "Patientez quelques secondes avant de recommencer.", flags: MessageFlags.Ephemeral });
      return;
    }
    await commande.executer(interaction);
  } else if (interaction.isStringSelectMenu()) {
    await commandes.get(interaction.customId.split(":")[0]!)?.menu?.(interaction);
  } else if (interaction.isButton()) {
    await commandes.get(interaction.customId.split(":")[0]!)?.bouton?.(interaction);
  } else if (interaction.isModalSubmit()) {
    await commandes.get(interaction.customId.split(":")[0]!)?.formulaire?.(interaction);
  }
}

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    await traiter(interaction);
  } catch (erreur) {
    if (!interaction.isRepliable()) return;
    const origine = interaction.isChatInputCommand() ? `/${interaction.commandName}` : "customId" in interaction ? interaction.customId : "";
    journaliserErreur(`Interaction ${origine}`, erreur);
    const content = "Une erreur est survenue. Réessayez dans un instant.";
    const reponse = { content, flags: MessageFlags.Ephemeral } as const;
    let envoi: Promise<unknown>;
    if (!interaction.deferred && !interaction.replied) envoi = interaction.reply(reponse);
    // Pour un bouton, editReply remplacerait le message qui le porte
    else if (interaction.isMessageComponent()) envoi = interaction.followUp(reponse);
    else envoi = interaction.editReply({ content });
    await envoi.catch((e: unknown) => journaliserErreur("Réponse d'erreur", e));
  }
});

client.on(Events.Error, (erreur) => journaliserErreur("Client Discord", erreur));

async function arreter(code: number): Promise<never> {
  await client.destroy().catch(() => {});
  process.exit(code);
}
process.on("SIGINT", () => void arreter(0));
process.on("SIGTERM", () => void arreter(0));
// Sans ces gestionnaires, Node écrirait l'erreur entière, avec le contenu de la requête
process.on("uncaughtException", (e) => { journaliserErreur("Erreur non gérée", e); void arreter(1); });
process.on("unhandledRejection", (e) => { journaliserErreur("Promesse non gérée", e); void arreter(1); });

try {
  await client.login(jeton);
} catch (erreur) {
  journaliserErreur("Connexion à Discord", erreur);
  await arreter(1);
}
