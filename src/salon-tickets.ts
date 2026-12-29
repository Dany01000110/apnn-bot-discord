import { ChannelType, DiscordAPIError, RESTJSONErrorCodes, Routes, type APIThreadChannel, type REST } from "discord.js";
import type { SalonTickets } from "./tickets.ts";

const EPOQUE_DISCORD = 1420070400000;

function filDisparu(erreur: unknown): boolean {
  return erreur instanceof DiscordAPIError && erreur.code === RESTJSONErrorCodes.UnknownChannel;
}

/** Date contenue dans un identifiant Discord : aucun message n'est lu */
export function dateIdentifiant(id: string): number {
  return Number(BigInt(id) >> 22n) + EPOQUE_DISCORD;
}

export function creerSalonTickets(rest: REST, salon: string): SalonTickets {
  return {
    async creerFil(name) {
      const fil = await rest.post(Routes.threads(salon), {
        body: { name, type: ChannelType.PrivateThread, invitable: false, auto_archive_duration: 10080 },
      }) as APIThreadChannel;
      return fil.id;
    },
    async ajouterMembre(fil, membre) { await rest.put(Routes.threadMembers(fil, membre)); },
    async poster(fil, body) { await rest.post(Routes.channelMessages(fil), { body }); },
    async verrouiller(fil, verrouille) {
      await rest.patch(Routes.channel(fil), { body: { archived: verrouille, locked: verrouille } });
    },
    async supprimer(fil) {
      try {
        await rest.delete(Routes.channel(fil));
      } catch (erreur) {
        if (!filDisparu(erreur)) throw erreur;
      }
    },
    async derniereActivite(fil) {
      try {
        const { last_message_id } = await rest.get(Routes.channel(fil)) as APIThreadChannel;
        return dateIdentifiant(last_message_id ?? fil);
      } catch (erreur) {
        if (filDisparu(erreur)) return null;
        throw erreur;
      }
    },
  };
}
