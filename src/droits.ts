import {
  PermissionFlagsBits as Droit, Routes, type APIGuildMember, type APIOverwrite, type APIRole, type APITextChannel, type APIUser, type REST,
} from "discord.js";
import type { ReglagesTickets } from "./config.ts";

type Regle = Pick<APIOverwrite, "id" | "allow" | "deny">;
export interface Contexte {
  serveur: string;
  equipe: string;
  roles: Pick<APIRole, "id" | "permissions" | "mentionable">[];
  regles: Regle[];
  bot: { id: string; roles: string[] };
}

/** Droits dans un salon, selon l'ordre de Discord : rôles, règle de @everyone, règles des rôles, règle du membre */
function calculer({ serveur, roles, regles }: Contexte, siens: string[], membre?: string): bigint {
  let droits = roles.filter((r) => r.id === serveur || siens.includes(r.id)).reduce((d, r) => d | BigInt(r.permissions), 0n);
  if (droits & Droit.Administrator) return ~0n;
  for (const groupe of [
    regles.filter((r) => r.id === serveur),
    regles.filter((r) => r.id !== serveur && siens.includes(r.id)),
    regles.filter((r) => r.id === membre),
  ]) {
    droits &= ~groupe.reduce((d, r) => d | BigInt(r.deny), 0n);
    droits |= groupe.reduce((d, r) => d | BigInt(r.allow), 0n);
  }
  return droits;
}

/** Réglages qui empêcheraient l'équipe de rejoindre les tickets. Discord n'y signale aucune erreur à l'ouverture. */
export function problemesEquipe(contexte: Contexte): string[] {
  const role = contexte.roles.find((r) => r.id === contexte.equipe);
  if (!role) return ["Le rôle DISCORD_TICKET_ROLE_ID n'existe pas sur ce serveur."];
  const problemes: string[] = [];
  if (!role.mentionable && !(calculer(contexte, contexte.bot.roles, contexte.bot.id) & Droit.MentionEveryone)) {
    problemes.push("L'équipe ne sera ni notifiée ni ajoutée aux tickets : donner au bot « Mentionner @everyone, @here et tous les rôles » dans le salon des tickets.");
  }
  const equipe = calculer(contexte, [contexte.equipe]);
  if (!(equipe & Droit.ViewChannel)) problemes.push("Le rôle de l'équipe ne voit pas le salon des tickets.");
  if (!(equipe & Droit.ManageThreads)) {
    problemes.push("L'équipe ne verra pas les tickets où elle n'a pas été ajoutée : donner « Gérer les fils » à son rôle dans le salon des tickets.");
  }
  return problemes;
}

export async function verifierEquipe(rest: REST, serveur: string, { salon, equipe }: ReglagesTickets): Promise<string[]> {
  const { id } = await rest.get(Routes.user()) as APIUser;
  const [roles, { permission_overwrites }, membre] = await Promise.all([
    rest.get(Routes.guildRoles(serveur)) as Promise<APIRole[]>,
    rest.get(Routes.channel(salon)) as Promise<APITextChannel>,
    rest.get(Routes.guildMember(serveur, id)) as Promise<APIGuildMember>,
  ]);
  return problemesEquipe({ serveur, equipe, roles, regles: permission_overwrites ?? [], bot: { id, roles: membre.roles } });
}
