import { Routes, type APIMessage, type EmbedBuilder, type REST, type RESTPostAPIChannelMessageJSONBody } from "discord.js";
import { COULEURS } from "./commandes/commande.ts";
import { presenterEtat } from "./commandes/status.ts";
import type { Destination } from "./config.ts";
import type { Etat } from "./etat.ts";
import type { Alerte, Gravite } from "./incidents.ts";

const INCIDENTS: Record<Exclude<Gravite, "ok">, { titre: string; texte: string; couleur: number; mention: boolean }> = {
  panne: {
    titre: "🔴 Panne du résolveur",
    texte: "dns.apnn.fr ne fonctionne plus. En attendant, utilisez un autre résolveur.",
    couleur: COULEURS.rouge, mention: true,
  },
  injoignable: {
    titre: "🔴 dns.apnn.fr ne répond pas au bot",
    texte: "Des serveurs sont en marche, mais les questions du bot restent sans réponse valide. Vous êtes peut-être concerné aussi.",
    couleur: COULEURS.rouge, mention: true,
  },
  degrade: {
    titre: "🟠 Service dégradé",
    texte: "Une partie des serveurs est hors service. Le résolveur répond toujours.",
    couleur: COULEURS.orange, mention: false,
  },
  mesures: {
    titre: "⚪ Mesures indisponibles",
    texte: "L'état des serveurs publié sur apnn.fr ne nous parvient plus. Le résolveur, lui, répond.",
    couleur: COULEURS.gris, mention: false,
  },
};

export function dureeLisible(secondes: number): string {
  const minutes = Math.max(1, Math.round(secondes / 60));
  if (minutes < 60) return `${minutes} min`;
  const heures = Math.floor(minutes / 60);
  if (heures < 24) return `${heures} h ${String(minutes % 60).padStart(2, "0")}`;
  return `${Math.floor(heures / 24)} j ${heures % 24} h`;
}

export function composer(alerte: Alerte, etat: Etat, role?: string): RESTPostAPIChannelMessageJSONBody {
  const embed: EmbedBuilder = presenterEtat(etat);
  let mention = false;
  if (alerte.type === "retablissement") {
    embed.setTitle("🟢 Service rétabli").setColor(COULEURS.vert).setDescription(
      `Tous les serveurs répondent. L'incident a duré environ ${dureeLisible(alerte.fin - alerte.debut)}, depuis <t:${Math.floor(alerte.debut)}:f>.`,
    );
  } else {
    const { gravite, hors } = alerte.situation;
    const incident = INCIDENTS[gravite as Exclude<Gravite, "ok">];
    mention = incident.mention;
    const lignes = [incident.texte];
    if (hors.length) lignes.push(`Hors service : ${hors.map((n) => `${n}.apnn.fr`).join(", ")}.`);
    lignes.push(`Début : <t:${Math.floor(alerte.debut)}:f>.`);
    embed.setTitle(incident.titre).setColor(incident.couleur).setDescription(lignes.join("\n"));
  }
  return {
    ...(mention && role ? { content: `<@&${role}>` } : {}),
    embeds: [embed.toJSON()],
    allowed_mentions: mention && role ? { roles: [role] } : { parse: [] },
  };
}

// L'API est appelée directement : sans intent, discord.js ne tient pas à jour la liste des salons
/** Rend l'identifiant du message */
export async function envoyer(rest: REST, { salon }: Destination, body: RESTPostAPIChannelMessageJSONBody): Promise<string> {
  return (await rest.post(Routes.channelMessages(salon), { body }) as APIMessage).id;
}
