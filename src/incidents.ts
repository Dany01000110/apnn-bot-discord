import { PERIME, type Etat } from "./etat.ts";

export const SEUIL = 3;

export const GRAVITES = ["ok", "mesures", "degrade", "injoignable", "panne"] as const;
export type Gravite = (typeof GRAVITES)[number];
export interface Situation { gravite: Gravite; hors: string[] }

export interface Suivi {
  annonce: Situation;
  debut: number | null;
  ecarts: number;
  ecartDepuis: number;
  oks: number;
  okDepuis: number;
}

export type Alerte =
  | { type: "incident"; situation: Situation; debut: number }
  | { type: "retablissement"; debut: number; fin: number };

export interface Observation {
  suivi: Suivi;
  annonce?: { alerte: Alerte; suivi: Suivi };
}

export function suiviApres(annonce: Situation, debut: number | null): Suivi {
  return { annonce, debut, ecarts: 0, ecartDepuis: 0, oks: 0, okDepuis: 0 };
}

export const SUIVI_INITIAL = suiviApres({ gravite: "ok", hors: [] }, null);

export function situer({ bilan, mesure, tempsDoh }: Etat): Situation {
  const hors = mesure && mesure.age <= PERIME
    ? Object.entries({ ...mesure.frontaux, ...mesure.resolveurs }).filter(([, marche]) => !marche).map(([nom]) => nom).sort()
    : [];
  if (bilan === "panne") return { gravite: "panne", hors };
  if (tempsDoh === null) return { gravite: bilan === "inconnu" ? "panne" : "injoignable", hors };
  if (bilan === "inconnu") return { gravite: "mesures", hors };
  return { gravite: bilan, hors };
}

function identiques(a: Situation, b: Situation): boolean {
  return a.gravite === b.gravite && a.hors.join() === b.hors.join();
}

export function observer(avant: Suivi, situation: Situation, maintenant: number): Observation {
  if (identiques(situation, avant.annonce)) return { suivi: suiviApres(avant.annonce, avant.debut) };

  const ok = situation.gravite === "ok";
  const suivi: Suivi = {
    ...avant,
    ecarts: avant.ecarts + 1,
    ecartDepuis: avant.ecarts ? avant.ecartDepuis : maintenant,
    oks: ok ? avant.oks + 1 : 0,
    okDepuis: ok && avant.oks ? avant.okDepuis : maintenant,
  };

  if (ok) {
    if (suivi.oks < SEUIL) return { suivi };
    const alerte: Alerte = { type: "retablissement", debut: avant.debut ?? suivi.ecartDepuis, fin: suivi.okDepuis };
    return { suivi, annonce: { alerte, suivi: suiviApres(situation, null) } };
  }
  // Les relevés n'ont pas à être identiques entre eux : une panne instable doit aussi être annoncée
  if (suivi.ecarts < SEUIL) return { suivi };
  const debut = avant.debut ?? suivi.ecartDepuis;
  return { suivi, annonce: { alerte: { type: "incident", situation, debut }, suivi: suiviApres(situation, debut) } };
}
