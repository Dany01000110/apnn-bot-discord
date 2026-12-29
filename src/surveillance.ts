import { setTimeout as attendre } from "node:timers/promises";
import type { Etat } from "./etat.ts";
import { observer, situer, suiviApres, type Alerte, type Suivi } from "./incidents.ts";
import { journaliserErreur } from "./journal.ts";
import { couvre, type GestionMaintenance } from "./maintenance.ts";

const INTERVALLE_MS = 60_000;

export interface Moyens {
  chargerEtat(): Promise<Etat>;
  annoncer(alerte: Alerte, etat: Etat): Promise<void>;
  enregistrer(suivi: Suivi): Promise<void>;
  maintenance: Pick<GestionMaintenance, "active" | "verifierEcheance">;
}

export async function relever(suivi: Suivi, moyens: Moyens, maintenant = Date.now() / 1000): Promise<Suivi> {
  const etat = await moyens.chargerEtat();
  const situation = situer(etat);
  // Le décompte repart de zéro : un serveur encore arrêté après la maintenance sera signalé normalement
  if (couvre(moyens.maintenance.active(), situation, suivi.annonce)) return suiviApres(suivi.annonce, suivi.debut);
  const observation = observer(suivi, situation, maintenant);
  if (!observation.annonce) return observation.suivi;
  try {
    await moyens.annoncer(observation.annonce.alerte, etat);
  } catch (erreur) {
    // Le suivi reste en attente : l'envoi sera retenté au prochain relevé
    journaliserErreur("Envoi d'une alerte", erreur);
    return observation.suivi;
  }
  try {
    await moyens.enregistrer(observation.annonce.suivi);
  } catch (erreur) {
    journaliserErreur("Enregistrement du suivi des incidents", erreur);
  }
  return observation.annonce.suivi;
}

/** `afficher` reçoit chaque relevé, une fois les alertes traitées */
export async function surveiller(suivi: Suivi, moyens: Moyens, afficher: (etat: Etat) => Promise<void>): Promise<never> {
  for (;;) {
    await moyens.maintenance.verifierEcheance();
    const etat = await moyens.chargerEtat();
    suivi = await relever(suivi, { ...moyens, chargerEtat: async () => etat });
    await afficher(etat);
    await attendre(INTERVALLE_MS);
  }
}
