// État des serveurs, avec les mêmes règles que static/status.js du dépôt apnn/site.
import { interroger } from "./dns.ts";

const ADRESSE = "https://apnn.fr/etat/serveurs.json";
const DELAI_MS = 5000;
/** Au-delà de cet âge, en secondes, on ne sait plus si le service fonctionne */
export const PERIME = 300;

export interface Mesure {
  /** Date de la mesure, en secondes Unix */
  date: number;
  /** Âge à la réception, d'après l'horloge du serveur web */
  age: number;
  frontaux: Record<string, boolean>;
  resolveurs: Record<string, boolean>;
}
export type Bilan = "ok" | "degrade" | "panne" | "inconnu";
export interface Etat { bilan: Bilan; mesure: Mesure | null; tempsDoh: number | null }

function lireServeurs(valeur: unknown): Record<string, boolean> | null {
  if (typeof valeur !== "object" || valeur === null || Array.isArray(valeur)) return null;
  const entrees = Object.entries(valeur);
  return entrees.length ? Object.fromEntries(entrees.map(([nom, marche]) => [nom, Boolean(marche)])) : null;
}

export function lireMesure(json: unknown, maintenant: number): Mesure | null {
  if (typeof json !== "object" || json === null) return null;
  const { date, frontaux, resolveurs } = json as Record<string, unknown>;
  const f = lireServeurs(frontaux);
  const r = lireServeurs(resolveurs);
  if (typeof date !== "number" || !f || !r) return null;
  return { date, age: maintenant - date, frontaux: f, resolveurs: r };
}

export function juger(mesure: Mesure | null): Bilan {
  if (!mesure || mesure.age > PERIME) return "inconnu";
  const frontaux = Object.values(mesure.frontaux);
  const resolveurs = Object.values(mesure.resolveurs);
  if (!frontaux.includes(true) || !resolveurs.includes(true)) return "panne";
  return frontaux.includes(false) || resolveurs.includes(false) ? "degrade" : "ok";
}

async function chargerMesure(): Promise<Mesure | null> {
  try {
    const r = await fetch(ADRESSE, { signal: AbortSignal.timeout(DELAI_MS) });
    if (!r.ok) return null;
    const maintenant = (Date.parse(r.headers.get("date") ?? "") || Date.now()) / 1000;
    return lireMesure(await r.json(), maintenant);
  } catch {
    return null;
  }
}

/** Question réelle au résolveur : distingue une panne du site d'une panne du DNS */
async function testerDoh(): Promise<number | null> {
  try {
    const r = await interroger("apnn.fr", "A");
    return r.code === 0 && r.reponses.length ? r.temps : null;
  } catch {
    return null;
  }
}

export async function chargerEtat(): Promise<Etat> {
  const [mesure, tempsDoh] = await Promise.all([chargerMesure(), testerDoh()]);
  return { bilan: juger(mesure), mesure, tempsDoh };
}
