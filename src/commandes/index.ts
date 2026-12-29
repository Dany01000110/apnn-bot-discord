import type { BaseInteraction } from "discord.js";
import type { GestionMaintenance } from "../maintenance.ts";
import type { Commande } from "./commande.ts";
import { configuration } from "./configuration.ts";
import { creerLookup } from "./lookup.ts";
import { creerMaintenance } from "./maintenance.ts";
import { creerStatus } from "./status.ts";
import { creerTicket, type DependancesTicket } from "./ticket.ts";

export interface Dependances {
  gestion: GestionMaintenance;
  /** Absent si le rôle du bureau n'est pas configuré : `/maintenance` n'est alors pas installée */
  estDuBureau?: (interaction: BaseInteraction) => Promise<boolean>;
  /** Absent si le salon des tickets n'est pas configuré : `/ticket` n'est alors pas installée */
  ticket?: DependancesTicket;
}

export function creerCommandes({ gestion, estDuBureau, ticket }: Dependances): Map<string, Commande> {
  const liste = [creerStatus(gestion), creerLookup(Boolean(ticket)), configuration];
  if (estDuBureau) liste.push(creerMaintenance(gestion, estDuBureau));
  if (ticket) liste.push(creerTicket(ticket));
  return new Map(liste.map((c) => [c.definition.name, c]));
}
