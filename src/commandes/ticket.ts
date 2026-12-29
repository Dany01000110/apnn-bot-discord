import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, escapeMarkdown, LabelBuilder, MessageFlags, ModalBuilder,
  SlashCommandBuilder, TextInputBuilder, TextInputStyle,
  type BaseInteraction, type ButtonInteraction, type ChatInputCommandInteraction, type ModalSubmitInteraction,
  type RESTPostAPIChannelMessageJSONBody,
} from "discord.js";
import { interroger, lireNom, verdict, type Resultat, type Verdict } from "../dns.ts";
import { creerLimite } from "../limite.ts";
import {
  CATEGORIES, CONSERVATION_JOURS, INACTIVITE_JOURS, numeroLisible, type Categorie, type GestionTickets,
} from "../tickets.ts";
import { COULEURS, type Commande } from "./commande.ts";

interface Champ { id: string; titre: string; exemple: string; long?: true }

const EMOJIS: Record<Categorie, string> = { "faux-positif": "🛡️", configuration: "⚙️", technique: "🔧", association: "🤝" };
const DESCRIPTION: Champ = { id: "description", titre: "Votre demande", exemple: "Décrivez votre demande", long: true };
const FORMULAIRES: Record<Categorie, Champ[]> = {
  "faux-positif": [
    { id: "domaine", titre: "Nom de domaine bloqué", exemple: "exemple.fr" },
    { id: "description", titre: "Qu'est-ce qui ne fonctionne plus ?", exemple: "Site, application, message d'erreur", long: true },
  ],
  configuration: [
    { id: "appareil", titre: "Appareil et version", exemple: "Android 16, Windows 11, box…" },
    { id: "description", titre: "Où êtes-vous bloqué ?", exemple: "Étape, message affiché, résultat de apnn.fr/dns-check", long: true },
  ],
  technique: [
    { id: "description", titre: "Quel est le problème ?", exemple: "Depuis quand, sur quel réseau, avec quel message", long: true },
  ],
  association: [DESCRIPTION],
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

export function creerFormulaire(categorie: Categorie): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`ticket:envoyer:${categorie}`)
    .setTitle(`Ticket : ${CATEGORIES[categorie]}`)
    .addLabelComponents(FORMULAIRES[categorie].map(({ id, titre, exemple, long }) => new LabelBuilder()
      .setLabel(titre)
      .setTextInputComponent(new TextInputBuilder().setCustomId(id).setPlaceholder(exemple).setRequired(true)
        .setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short).setMaxLength(long ? 900 : 200))));
}

export function composerPanneau(): RESTPostAPIChannelMessageJSONBody {
  const embed = new EmbedBuilder().setTitle("🎫 Contacter l'équipe").setColor(COULEURS.vert).setDescription([
    "Choisissez un sujet : un fil privé s'ouvre entre vous et l'équipe de l'APNN.",
    "",
    `Un ticket est fermé après ${INACTIVITE_JOURS} jours sans message, et supprimé ${CONSERVATION_JOURS} jours après sa fermeture.`,
    "Discord voit ce que vous y écrivez. Pour l'éviter : contact@apnn.fr.",
  ].join("\n"));
  const boutons = new ActionRowBuilder<ButtonBuilder>().addComponents(Object.entries(CATEGORIES).map(([id, nom]) =>
    new ButtonBuilder().setCustomId(`ticket:ouvrir:${id}`).setLabel(nom).setEmoji(EMOJIS[id as Categorie]).setStyle(ButtonStyle.Secondary)));
  return { embeds: [embed.toJSON()], components: [boutons.toJSON()], allowed_mentions: { parse: [] } };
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
    .setTitle(`${EMOJIS[categorie]} Ticket ${numeroLisible(numero)} : ${CATEGORIES[categorie]}`)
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

  async function bouton(interaction: ButtonInteraction): Promise<void> {
    const [, action, categorie] = interaction.customId.split(":");
    if (action === "ouvrir") {
      if (estCategorie(categorie)) await interaction.showModal(creerFormulaire(categorie));
      return;
    }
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
    const reponses = FORMULAIRES[categorie].map(({ id, titre }) => ({ id, nom: titre, valeur: interaction.fields.getTextInputValue(id).trim() }));

    let domaine: string | null = null;
    if (categorie === "faux-positif") {
      const reponse = reponses.find((r) => r.id === "domaine")!;
      const lu = lireNom(reponse.valeur);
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
      reponses.push({ id: "verification", nom: "Vérification", valeur: v ? RESULTATS[v] : "impossible, dns.apnn.fr n'a pas répondu au bot" });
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
      .addSubcommand((s) => s.setName("panneau").setDescription("Publier les boutons d'ouverture dans le salon des tickets (équipe)"))
      .toJSON(),
    executer, bouton, formulaire,
  };
}
