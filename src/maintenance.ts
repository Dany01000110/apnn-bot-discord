import type { Gravite, Situation } from "./incidents.ts";
import { journaliserErreur } from "./journal.ts";

export interface Maintenance {
  /** Dates en secondes Unix */
  debut: number;
  fin: number;
  /** Le résolveur peut cesser de répondre : même les alertes de panne sont suspendues */
  coupure: boolean;
  motif: string | null;
}
export type Annonce = { type: "debut" | "modification"; maintenance: Maintenance } | { type: "fin" };

export interface MoyensMaintenance {
  publier(annonce: Annonce): Promise<void>;
  enregistrer(maintenance: Maintenance | null): Promise<void>;
  /** En secondes Unix */
  horloge?(): number;
}

const GRAVES: Gravite[] = ["panne", "injoignable"];

/** Vrai si la situation est couverte par la maintenance et ne doit pas déclencher d'alerte */
export function couvre(maintenance: Maintenance | null, situation: Situation, annonce: Situation): boolean {
  if (!maintenance || situation.gravite === "ok") return false;
  if (maintenance.coupure) return true;
  // Après une panne annoncée, le retour à un service dégradé reste une nouvelle à donner
  return !GRAVES.includes(situation.gravite) && !GRAVES.includes(annonce.gravite);
}

export class GestionMaintenance {
  private courante: Maintenance | null;
  private readonly moyens: MoyensMaintenance;
  private ecriture: Promise<void> = Promise.resolve();

  constructor(initiale: Maintenance | null, moyens: MoyensMaintenance) {
    this.courante = initiale;
    this.moyens = moyens;
  }

  private maintenant(): number { return this.moyens.horloge?.() ?? Date.now() / 1000; }

  /** Maintenance en cours, ou `null`. Une maintenance oubliée cesse d'elle-même à la fin prévue. */
  active(): Maintenance | null {
    return this.courante && this.maintenant() < this.courante.fin ? this.courante : null;
  }

  /** Commence une maintenance ou remplace celle en cours. `publiee` est faux si l'annonce n'est pas partie. */
  async commencer(minutes: number, coupure: boolean, motif: string | null): Promise<{ maintenance: Maintenance; publiee: boolean }> {
    const maintenant = this.maintenant();
    const enCours = this.active();
    const maintenance = { debut: enCours?.debut ?? maintenant, fin: maintenant + minutes * 60, coupure, motif };
    await this.changer(maintenance);
    return { maintenance, publiee: await this.publier({ type: enCours ? "modification" : "debut", maintenance }) };
  }

  /** `null` si aucune maintenance n'était en cours */
  async terminer(): Promise<{ publiee: boolean } | null> {
    if (!this.active()) return null;
    await this.changer(null);
    return { publiee: await this.publier({ type: "fin" }) };
  }

  /** À appeler régulièrement : annonce la fin d'une maintenance arrivée à échéance, et réessaie en cas d'échec */
  async verifierEcheance(): Promise<void> {
    const echue = this.courante;
    if (!echue || this.active()) return;
    // Une nouvelle maintenance a pu commencer pendant l'envoi
    if (await this.publier({ type: "fin" }) && this.courante === echue) await this.changer(null);
  }

  private async publier(annonce: Annonce): Promise<boolean> {
    try {
      await this.moyens.publier(annonce);
      return true;
    } catch (erreur) {
      journaliserErreur("Annonce de maintenance", erreur);
      return false;
    }
  }

  private changer(maintenance: Maintenance | null): Promise<void> {
    this.courante = maintenance;
    // Une écriture à la fois, toujours avec le dernier état
    this.ecriture = this.ecriture.then(() => this.moyens.enregistrer(this.courante))
      .catch((erreur: unknown) => journaliserErreur("Enregistrement de la maintenance", erreur));
    return this.ecriture;
  }
}
