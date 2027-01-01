import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from "discord.js";
import { chargerEtat, type Bilan, type Etat } from "../etat.ts";
import type { GestionMaintenance, Maintenance } from "../maintenance.ts";
import { COULEURS, type Commande } from "./commande.ts";
import { decrireMaintenance } from "./maintenance.ts";

const BILANS: Record<Bilan, { titre: string; couleur: number }> = {
  ok: { titre: "🟢 Tous les serveurs répondent", couleur: COULEURS.vert },
  degrade: { titre: "🟠 Service dégradé", couleur: COULEURS.orange },
  panne: { titre: "🔴 Service en panne", couleur: COULEURS.rouge },
  inconnu: { titre: "⚪ État inconnu", couleur: COULEURS.gris },
};

function lister(serveurs: Record<string, boolean>): string {
  return Object.entries(serveurs).map(([nom, marche]) => `${marche ? "🟢" : "🔴"} ${nom}.apnn.fr`).join("\n");
}

export function presenterEtat({ bilan, mesure, tempsDoh }: Etat, maintenance: Maintenance | null = null): EmbedBuilder {
  const contradiction = bilan === "ok" && tempsDoh === null;
  const embed = new EmbedBuilder()
    .setURL("https://apnn.fr/status/")
    .setTitle(contradiction ? "🟠 Serveurs en marche, mais injoignables depuis le bot" : BILANS[bilan].titre)
    .setColor(contradiction ? COULEURS.orange : BILANS[bilan].couleur)
    .setFooter({ text: "Le résolveur est en bêta : des coupures sont possibles." });

  if (!mesure) embed.setDescription("Aucune mesure reçue d'apnn.fr.");
  else if (bilan === "inconnu") {
    embed.setDescription(`Dernière mesure reçue <t:${Math.floor(mesure.date)}:R>. Depuis, nous ne savons pas si le service fonctionne.`);
  } else {
    embed.setDescription(`Mesuré <t:${Math.floor(mesure.date)}:R>.`).addFields(
      { name: "Frontaux", value: lister(mesure.frontaux), inline: true },
      { name: "Résolveurs", value: lister(mesure.resolveurs), inline: true },
    );
  }
  if (maintenance) embed.addFields({ name: "🔧 Maintenance en cours", value: decrireMaintenance(maintenance) });
  return embed.addFields({
    name: "Test DoH depuis le bot",
    value: tempsDoh === null ? "🔴 Pas de réponse valide de dns.apnn.fr" : `🟢 Réponse en ${tempsDoh} ms`,
  });
}

export const creerStatus = (gestion: GestionMaintenance): Commande => ({
  definition: new SlashCommandBuilder()
    .setName("status")
    .setDescription("État du résolveur DNS de l'APNN")
    .toJSON(),
  async executer(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await interaction.editReply({ embeds: [presenterEtat(await chargerEtat(), gestion.active())] });
  },
});
