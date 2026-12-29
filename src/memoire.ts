import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { GRAVITES, SUIVI_INITIAL, suiviApres, type Gravite, type Suivi } from "./incidents.ts";
import type { Maintenance } from "./maintenance.ts";
import type { Emplacement } from "./statut.ts";

async function lire<T>(fichier: string, defaut: T, convertir: (json: any) => T | undefined): Promise<T> {
  let texte: string;
  try {
    texte = await readFile(fichier, "utf8");
  } catch (erreur) {
    if ((erreur as NodeJS.ErrnoException).code === "ENOENT") return defaut;
    throw erreur;
  }
  try {
    const valeur = convertir(JSON.parse(texte));
    if (valeur !== undefined) return valeur;
  } catch {}
  console.error(`${fichier} est illisible, il est ignoré.`);
  return defaut;
}

async function ecrire(fichier: string, contenu: unknown): Promise<void> {
  await mkdir(dirname(fichier), { recursive: true });
  await writeFile(fichier + ".tmp", JSON.stringify(contenu));
  await rename(fichier + ".tmp", fichier);
}

export function charger(fichier: string): Promise<Suivi> {
  return lire(fichier, SUIVI_INITIAL, ({ gravite, hors, debut }: { gravite: Gravite; hors: unknown; debut: unknown }) => {
    const valide = GRAVITES.includes(gravite) && Array.isArray(hors) && hors.every((n) => typeof n === "string")
      && (gravite === "ok" ? debut === null : typeof debut === "number");
    return valide ? suiviApres({ gravite, hors: hors as string[] }, debut as number | null) : undefined;
  });
}

export function enregistrer(fichier: string, { annonce, debut }: Suivi): Promise<void> {
  return ecrire(fichier, { ...annonce, debut });
}

export function chargerMaintenance(fichier: string): Promise<Maintenance | null> {
  return lire<Maintenance | null>(fichier, null, (json) => {
    if (json === null) return null;
    const { debut, fin, coupure, motif } = json;
    const valide = typeof debut === "number" && typeof fin === "number" && typeof coupure === "boolean"
      && (motif === null || typeof motif === "string");
    return valide ? { debut, fin, coupure, motif } : undefined;
  });
}

export function enregistrerMaintenance(fichier: string, maintenance: Maintenance | null): Promise<void> {
  return ecrire(fichier, maintenance);
}

export function chargerArticles(fichier: string): Promise<string[] | null> {
  return lire<string[] | null>(fichier, null, (json) =>
    Array.isArray(json) && json.every((id) => typeof id === "string") ? json : undefined);
}

export function enregistrerArticles(fichier: string, vus: string[]): Promise<void> {
  return ecrire(fichier, vus);
}

export function chargerStatut(fichier: string): Promise<Emplacement | null> {
  return lire<Emplacement | null>(fichier, null, ({ salon, message }) =>
    typeof salon === "string" && typeof message === "string" ? { salon, message } : undefined);
}

export function enregistrerStatut(fichier: string, emplacement: Emplacement): Promise<void> {
  return ecrire(fichier, emplacement);
}
