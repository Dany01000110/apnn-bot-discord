import {
  EmbedBuilder, MessageFlags, SlashCommandBuilder,
  type ChatInputCommandInteraction, type RESTPostAPIChannelMessageJSONBody,
} from "discord.js";
import type { Annonce, GestionMaintenance, Maintenance } from "../maintenance.ts";
import { COULEURS, type Commande } from "./commande.ts";

const DUREE_MAX = 24 * 60;

export function decrireMaintenance({ fin, coupure, motif }: Maintenance): string {
  const f = Math.floor(fin);
  return [
    coupure
      ? "Le résolveur peut cesser de répondre. En attendant, utilisez un autre résolveur."
      : "Le résolveur devrait continuer à répondre.",
    `Fin prévue : <t:${f}:f> (<t:${f}:R>).`,
    ...(motif ? [`Motif : ${motif}`] : []),
  ].join("\n");
}

export function composerMaintenance(annonce: Annonce): RESTPostAPIChannelMessageJSONBody {
  const embed = new EmbedBuilder().setURL("https://apnn.fr/status/");
  if (annonce.type === "fin") {
    embed.setTitle("🔧 Maintenance terminée").setColor(COULEURS.gris).setDescription("La surveillance reprend normalement.");
  } else {
    embed.setTitle(annonce.type === "debut" ? "🔧 Maintenance en cours" : "🔧 Maintenance modifiée")
      .setColor(COULEURS.orange).setDescription(decrireMaintenance(annonce.maintenance));
  }
  return { embeds: [embed.toJSON()], allowed_mentions: { parse: [] } };
}

export function creerMaintenance(
  gestion: GestionMaintenance,
  estDuBureau: (interaction: ChatInputCommandInteraction) => Promise<boolean>,
): Commande {
  return {
    definition: new SlashCommandBuilder()
      .setName("maintenance")
      .setDescription("Suspendre les alertes pendant une intervention (réservé au bureau)")
      .addSubcommand((s) => s.setName("debut").setDescription("Commencer une maintenance, ou modifier celle en cours")
        .addIntegerOption((o) => o.setName("duree").setDescription("Durée en minutes, à partir de maintenant")
          .setRequired(true).setMinValue(5).setMaxValue(DUREE_MAX))
        .addBooleanOption((o) => o.setName("coupure")
          .setDescription("Le résolveur entier va-t-il s'arrêter ? Si oui, aucune panne ne sera signalée").setRequired(true))
        .addStringOption((o) => o.setName("motif").setDescription("Motif, publié avec l'annonce").setMaxLength(200)))
      .addSubcommand((s) => s.setName("fin").setDescription("Terminer la maintenance en cours"))
      .toJSON(),

    async executer(interaction) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      if (!await estDuBureau(interaction)) {
        await interaction.editReply("Cette commande est réservée au bureau de l'APNN.");
        return;
      }
      const nonPubliee = "\n⚠️ L'annonce n'a pas pu être publiée dans le salon des alertes.";

      if (interaction.options.getSubcommand() === "fin") {
        const resultat = await gestion.terminer();
        await interaction.editReply(resultat
          ? "Maintenance terminée. Si un serveur est encore arrêté, une alerte partira d'ici 2 à 3 minutes."
            + (resultat.publiee ? "" : nonPubliee)
          : "Aucune maintenance en cours.");
        return;
      }

      const { maintenance, publiee } = await gestion.commencer(
        interaction.options.getInteger("duree", true),
        interaction.options.getBoolean("coupure", true),
        interaction.options.getString("motif")?.trim() || null,
      );
      await interaction.editReply(
        (maintenance.coupure
          ? "Toutes les alertes d'incident sont suspendues"
          : "Les alertes de service dégradé et de mesures indisponibles sont suspendues. Une panne totale sera toujours signalée. Maintenance")
        + ` jusqu'à <t:${Math.floor(maintenance.fin)}:t>. Pour terminer plus tôt : \`/maintenance fin\`.`
        + (publiee ? "" : nonPubliee),
      );
    },
  };
}
