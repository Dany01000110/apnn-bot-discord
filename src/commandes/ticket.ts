import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, escapeMarkdown, LabelBuilder, MessageFlags, ModalBuilder,
  SlashCommandBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
  type BaseInteraction, type ButtonInteraction, type ChatInputCommandInteraction, type ModalSubmitInteraction,
  type RESTPostAPIChannelMessageJSONBody, type StringSelectMenuInteraction,
} from "discord.js";
import { interroger, lireNom, verdict, type Resultat, type Verdict } from "../dns.ts";
import { journaliserErreur } from "../journal.ts";
import { creerLimite } from "../limite.ts";
import {
  CATEGORIES, CONSERVATION_JOURS, INACTIVITE_JOURS, numeroLisible, type Categorie, type GestionTickets,
} from "../tickets.ts";
import { COULEURS, type Commande } from "./commande.ts";
import { GUIDES } from "./configuration.ts";

interface Champ {
  id: string;
  titre: string;
  aide?: string;
  /** Liste de choix. Sans elle, le champ est un texte libre. */
  choix?: string[];
  long?: true;
  facultatif?: true;
}
interface Sujet { emoji: string; resume: string; champs: Champ[] }

const VERIFICATION: Champ = {
  id: "verification", titre: "Que dit apnn.fr/dns-check ?", aide: "Cette page indique si vous passez par nos DNS", facultatif: true,
  choix: ["J'utilise l'APNN, en chiffré", "J'utilise l'APNN, sans chiffrement", "Je n'utilise pas l'APNN", "Je n'ai pas essayé"],
};
// Cinq champs au plus par formulaire : c'est la limite de Discord
const SUJETS: Record<Categorie, Sujet> = {
  "faux-positif": {
    emoji: "🛡️", resume: "Un site ou une application est bloqué à tort",
    champs: [
      { id: "domaine", titre: "Nom de domaine bloqué", aide: "Exemple : exemple.fr. En cas de doute, l'adresse du site" },
      { id: "usage", titre: "Où le blocage se produit-il ?", choix: ["Site web", "Application mobile", "Logiciel ou jeu", "Objet connecté ou TV", "Autre"] },
      { id: "description", titre: "Qu'est-ce qui ne fonctionne plus ?", aide: "Page blanche, connexion impossible, message d'erreur…", long: true },
    ],
  },
  configuration: {
    emoji: "⚙️", resume: "Utiliser nos DNS sur un appareil ou une box",
    champs: [
      { id: "appareil", titre: "Appareil ou logiciel", choix: [...Object.values(GUIDES).map((g) => g.nom), "Autre"] },
      { id: "version", titre: "Modèle et version", aide: "Exemples : Galaxy S25 sous Android 16, Livebox 7", facultatif: true },
      VERIFICATION,
      { id: "description", titre: "Où êtes-vous bloqué ?", aide: "L'étape concernée et le message affiché", long: true },
    ],
  },
  technique: {
    emoji: "🔧", resume: "Panne, lenteur ou erreur avec nos DNS",
    champs: [
      { id: "symptome", titre: "Que se passe-t-il ?", choix: ["Plus aucun site ne s'ouvre", "Certains sites ne s'ouvrent pas", "C'est lent", "Coupures par moments", "Problème sur le site apnn.fr", "Autre"] },
      { id: "debut", titre: "Depuis quand ?", aide: "Exemple : hier vers 18 h", facultatif: true },
      { id: "reseau", titre: "Appareil et opérateur Internet", aide: "Exemple : Windows 11, fibre Orange en Wi-Fi", facultatif: true },
      VERIFICATION,
      { id: "description", titre: "Détails", aide: "Sites concernés, messages d'erreur, ce que vous avez déjà essayé", long: true },
    ],
  },
  association: {
    emoji: "🤝", resume: "Adhésion, don, bénévolat, partenariat",
    champs: [
      { id: "objet", titre: "Objet de la demande", choix: ["Adhésion", "Don ou financement", "Bénévolat", "Partenariat ou hébergement", "Presse", "Autre"] },
      { id: "description", titre: "Votre demande", long: true },
    ],
  },
};
const RESULTATS: Record<Exclude<Verdict, "refus">, string> = {
  bloque: "🛡️ bloqué par nos listes",
  trouve: "🟢 non bloqué, il répond normalement",
  vide: "🟢 non bloqué, mais sans adresse IPv4",
  inexistant: "⚪ non bloqué, mais ce nom n'existe pas",
  bogus: "🔴 non bloqué, mais sa signature DNSSEC est invalide",
  echec: "🔴 sans réponse du résolveur",
};

const estCategorie = (valeur: string | undefined): valeur is Categorie => valeur !== undefined && Object.hasOwn(CATEGORIES, valeur);
const prive = (content: string) => ({ content, flags: MessageFlags.Ephemeral } as const);

function creerChamp({ id, titre, aide, choix, long, facultatif }: Champ): LabelBuilder {
  const champ = new LabelBuilder().setLabel(titre);
  if (aide) champ.setDescription(aide);
  if (choix) {
    return champ.setStringSelectMenuComponent(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder("Choisir")
      .setRequired(!facultatif).addOptions(choix.map((c) => ({ label: c, value: c }))));
  }
  return champ.setTextInputComponent(new TextInputBuilder().setCustomId(id).setRequired(!facultatif)
    .setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short).setMaxLength(long ? 900 : 200));
}

export function creerFormulaire(categorie: Categorie): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`ticket:envoyer:${categorie}`)
    .setTitle(`Ticket : ${CATEGORIES[categorie]}`)
    .addLabelComponents(SUJETS[categorie].champs.map(creerChamp));
}

export function composerPanneau(): RESTPostAPIChannelMessageJSONBody {
  const embed = new EmbedBuilder().setTitle("🎫 Contacter l'équipe").setColor(COULEURS.vert).setDescription([
    "Choisissez un sujet dans la liste et remplissez le formulaire : un fil privé s'ouvre entre vous et l'équipe de l'APNN.",
    "",
    `Un ticket est fermé après ${INACTIVITE_JOURS} jours sans message, et supprimé ${CONSERVATION_JOURS} jours après sa fermeture.`,
    "Discord voit ce que vous y écrivez. Pour l'éviter : contact@apnn.fr.",
  ].join("\n"));
  const liste = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder().setCustomId("ticket:sujet").setPlaceholder("Quel est le sujet de votre demande ?")
      .addOptions(Object.entries(SUJETS).map(([value, { emoji, resume }]) =>
        ({ label: CATEGORIES[value as Categorie], description: resume, value, emoji: { name: emoji } }))));
  return { embeds: [embed.toJSON()], components: [liste.toJSON()], allowed_mentions: { parse: [] } };
}

function boutonsTicket(categorie: Categorie, pris: boolean): ActionRowBuilder<ButtonBuilder> {
  const bouton = (action: string, nom: string, style: ButtonStyle) =>
    new ButtonBuilder().setCustomId(`ticket:${action}`).setLabel(nom).setStyle(style);
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...(pris ? [] : [bouton("prendre", "Prendre en charge", ButtonStyle.Primary)]),
    ...(categorie === "faux-positif" ? [bouton("verifier", "Vérifier le blocage", ButtonStyle.Secondary)] : []),
    bouton("fermer", "Fermer", ButtonStyle.Danger),
  );
}

export function composerTicket(
  numero: number, categorie: Categorie, membre: string, equipe: string, reponses: { nom: string; valeur: string }[],
): RESTPostAPIChannelMessageJSONBody {
  const embed = new EmbedBuilder()
    .setTitle(`${SUJETS[categorie].emoji} Ticket ${numeroLisible(numero)} : ${CATEGORIES[categorie]}`)
    .setColor(COULEURS.orange)
    .setDescription("L'équipe vous répondra ici. Vous pouvez ajouter des précisions ou des captures d'écran.")
    // Un lien masqué dans la réponse d'un membre pourrait tromper l'équipe
    .addFields(reponses.map(({ nom, valeur }) => ({ name: nom, value: escapeMarkdown(valeur, { maskedLink: true }).slice(0, 1024) || "-" })))
    .setFooter({ text: `Fermé après ${INACTIVITE_JOURS} jours sans message, supprimé ${CONSERVATION_JOURS} jours après.` });
  return {
    content: `<@${membre}> <@&${equipe}>`,
    embeds: [embed.toJSON()],
    components: [boutonsTicket(categorie, false).toJSON()],
    allowed_mentions: { users: [membre], roles: [equipe] },
  };
}

export interface DependancesTicket {
  gestion: GestionTickets;
  /** Rôle mentionné à l'ouverture d'un ticket */
  equipe: string;
  estDeLEquipe(interaction: BaseInteraction): Promise<boolean>;
  publierPanneau(message: RESTPostAPIChannelMessageJSONBody): Promise<void>;
  actualiserPanneau(id: string, message: RESTPostAPIChannelMessageJSONBody): Promise<void>;
  interroger?(nom: string): Promise<Resultat>;
}

export function creerTicket(d: DependancesTicket): Commande {
  const { gestion } = d;
  const autoriserOuverture = creerLimite(2 * 60_000);
  const autoriserVerification = creerLimite(10_000);

  /** `null` si la vérification n'a pas abouti */
  async function verifier(domaine: string): Promise<Exclude<Verdict, "refus"> | null> {
    try {
      const v = verdict(await (d.interroger ?? ((nom) => interroger(nom, "A")))(domaine));
      return v === "refus" ? null : v;
    } catch {
      return null;
    }
  }

  async function executer(interaction: ChatInputCommandInteraction): Promise<void> {
    const action = interaction.options.getSubcommand();
    if (action === "ouvrir") {
      await interaction.showModal(creerFormulaire(interaction.options.getString("sujet", true) as Categorie));
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const ici = gestion.trouver(interaction.channelId);

    if (action === "fermer") {
      if (!ici || ici.clos !== null) {
        await interaction.editReply("À utiliser dans le fil d'un ticket ouvert.");
        return;
      }
      const motif = interaction.options.getString("motif")?.trim();
      // La réponse part avant : le fil est archivé juste après
      await interaction.editReply("Fermeture du ticket.");
      await gestion.fermer(ici.fil, `🔒 Ticket fermé par <@${interaction.user.id}>.${motif ? ` Motif : ${motif}` : ""}`);
      return;
    }

    if (!await d.estDeLEquipe(interaction)) {
      await interaction.editReply("Cette commande est réservée à l'équipe de l'APNN.");
      return;
    }
    if (action === "ajouter") {
      if (!ici || ici.clos !== null) {
        await interaction.editReply("À utiliser dans le fil d'un ticket ouvert.");
        return;
      }
      const membre = interaction.options.getUser("membre", true);
      await gestion.ajouterMembre(ici.fil, membre.id);
      await gestion.poster(ici.fil, `➕ <@${membre.id}> a été ajouté au ticket.`);
      await interaction.editReply("Membre ajouté.");
    } else if (action === "rouvrir") {
      const ticket = await gestion.rouvrir(interaction.options.getInteger("numero", true));
      await interaction.editReply(ticket ? `Ticket rouvert : <#${ticket.fil}>` : "Aucun ticket fermé ne porte ce numéro.");
    } else if (action === "liste") {
      const ouverts = gestion.ouverts();
      const lignes = ouverts.slice(0, 20).map((t) =>
        `${numeroLisible(t.numero)} · ${CATEGORIES[t.categorie]} · <#${t.fil}> · ouvert <t:${Math.floor(t.ouvert / 1000)}:R>`);
      if (ouverts.length > lignes.length) lignes.push(`Et ${ouverts.length - lignes.length} autre(s).`);
      await interaction.editReply(lignes.join("\n") || "Aucun ticket ouvert.");
    } else {
      await d.publierPanneau(composerPanneau());
      await interaction.editReply("Panneau publié dans le salon des tickets.");
    }
  }

  async function menu(interaction: StringSelectMenuInteraction): Promise<void> {
    const categorie = interaction.values[0];
    if (!estCategorie(categorie)) return;
    await interaction.showModal(creerFormulaire(categorie));
    // Discord garde le choix affiché : sans cela, un formulaire annulé ne pourrait pas être rouvert sur le même sujet
    await d.actualiserPanneau(interaction.message.id, composerPanneau())
      .catch((erreur: unknown) => journaliserErreur("Remise à zéro de la liste des sujets", erreur));
  }

  async function bouton(interaction: ButtonInteraction): Promise<void> {
    const action = interaction.customId.split(":")[1];
    await interaction.deferUpdate();
    const ticket = gestion.trouver(interaction.channelId);
    if (!ticket || ticket.clos !== null) {
      await interaction.followUp(prive("Ce ticket est fermé."));
      return;
    }
    if (action === "fermer") {
      await gestion.fermer(ticket.fil, `🔒 Ticket fermé par <@${interaction.user.id}>.`);
    } else if (action === "verifier" && ticket.domaine) {
      if (!autoriserVerification(ticket.fil)) {
        await interaction.followUp(prive("Patientez quelques secondes avant de vérifier à nouveau."));
        return;
      }
      const v = await verifier(ticket.domaine);
      await gestion.poster(ticket.fil, v ? `\`${ticket.domaine}\` : ${RESULTATS[v]}.` : "Vérification impossible : dns.apnn.fr n'a pas répondu au bot.");
    } else if (action === "prendre") {
      if (!await d.estDeLEquipe(interaction)) {
        await interaction.followUp(prive("Ce bouton est réservé à l'équipe de l'APNN."));
        return;
      }
      const embed = EmbedBuilder.from(interaction.message.embeds[0]!).setColor(COULEURS.vert)
        .addFields({ name: "Pris en charge par", value: `<@${interaction.user.id}>` });
      await interaction.editReply({ embeds: [embed], components: [boutonsTicket(ticket.categorie, true)] });
    }
  }

  async function formulaire(interaction: ModalSubmitInteraction): Promise<void> {
    const categorie = interaction.customId.split(":")[2];
    if (!estCategorie(categorie)) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const reponses = SUJETS[categorie].champs.map(({ id, titre, choix }) => ({
      id, nom: titre,
      valeur: choix ? interaction.fields.getStringSelectValues(id).join(", ") : interaction.fields.getTextInputValue(id).trim(),
    })).filter((r) => r.valeur);
    const guide = Object.values(GUIDES).find((g) => g.nom === reponses.find((r) => r.id === "appareil")?.valeur);
    if (guide) reponses.push({ id: "guide", nom: "Marche à suivre", valeur: `https://apnn.fr/configuration/#${guide.ancre}` });

    let domaine: string | null = null;
    if (categorie === "faux-positif") {
      const reponse = reponses.find((r) => r.id === "domaine");
      const lu = reponse && lireNom(reponse.valeur);
      if (!lu || lu.inverse || !lu.nom.includes(".") || lu.nom === ".") {
        await interaction.editReply("Ce n'est pas un nom de domaine. Exemple : `exemple.fr`.");
        return;
      }
      domaine = lu.nom;
      const v = await verifier(domaine);
      if (v && v !== "bloque" && v !== "echec") {
        await interaction.editReply(`\`${domaine}\` : ${RESULTATS[v]}. Le blocage vient peut-être d'un autre nom utilisé par le site, ou d'un autre `
          + `filtre sur votre appareil. Si le problème continue, ouvrez un ticket « ${CATEGORIES.technique} ».`);
        return;
      }
      reponse.valeur = domaine;
      reponses.push({ id: "blocage", nom: "Vérification du blocage", valeur: v ? RESULTATS[v] : "impossible, dns.apnn.fr n'a pas répondu au bot" });
    }

    if (!autoriserOuverture(interaction.user.id)) {
      await interaction.editReply("Vous venez d'ouvrir un ticket. Patientez 2 minutes avant d'en ouvrir un autre.");
      return;
    }
    const ticket = await gestion.ouvrir(categorie, interaction.user.id, domaine, (numero) =>
      composerTicket(numero, categorie, interaction.user.id, d.equipe, reponses));
    await interaction.editReply(`Votre ticket est ouvert : <#${ticket.fil}>`);
  }

  return {
    definition: new SlashCommandBuilder()
      .setName("ticket")
      .setDescription("Contacter l'équipe de l'APNN dans un fil privé")
      .addSubcommand((s) => s.setName("ouvrir").setDescription("Ouvrir un ticket")
        .addStringOption((o) => o.setName("sujet").setDescription("Sujet de votre demande").setRequired(true)
          .addChoices(Object.entries(CATEGORIES).map(([value, name]) => ({ name, value })))))
      .addSubcommand((s) => s.setName("fermer").setDescription("Fermer le ticket de ce fil")
        .addStringOption((o) => o.setName("motif").setDescription("Motif, affiché dans le ticket").setMaxLength(300)))
      .addSubcommand((s) => s.setName("ajouter").setDescription("Ajouter un membre au ticket de ce fil (équipe)")
        .addUserOption((o) => o.setName("membre").setDescription("Membre à ajouter").setRequired(true)))
      .addSubcommand((s) => s.setName("rouvrir").setDescription("Rouvrir un ticket fermé (équipe)")
        .addIntegerOption((o) => o.setName("numero").setDescription("Numéro du ticket").setRequired(true).setMinValue(1)))
      .addSubcommand((s) => s.setName("liste").setDescription("Lister les tickets ouverts (équipe)"))
      .addSubcommand((s) => s.setName("panneau").setDescription("Publier la liste des sujets dans le salon des tickets (équipe)"))
      .toJSON(),
    executer, menu, bouton, formulaire,
  };
}
