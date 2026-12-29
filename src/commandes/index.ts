import type { ChatInputCommandInteraction } from "discord.js";
import type { GestionMaintenance } from "../maintenance.ts";
import type { Commande } from "./commande.ts";
import { configuration } from "./configuration.ts";
import { lookup } from "./lookup.ts";
import { creerMaintenance } from "./maintenance.ts";
import { creerStatus } from "./status.ts";

export interface Dependances {
  gestion: GestionMaintenance;
  /** Absent si le rôle du bureau n'est pas configuré : `/maintenance` n'est alors pas installée */
  estDuBureau?: (interaction: ChatInputCommandInteraction) => Promise<boolean>;
}

export function creerCommandes({ gestion, estDuBureau }: Dependances): Map<string, Commande> {
  const liste = [creerStatus(gestion), lookup, configuration];
  if (estDuBureau) liste.push(creerMaintenance(gestion, estDuBureau));
  return new Map(liste.map((c) => [c.definition.name, c]));
}
