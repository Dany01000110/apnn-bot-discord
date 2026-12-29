import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { composer, dureeLisible } from "../src/alertes.ts";
import { juger, lireMesure, type Etat } from "../src/etat.ts";
import { situer, SUIVI_INITIAL, type Alerte, type Suivi } from "../src/incidents.ts";
import type { Maintenance } from "../src/maintenance.ts";
import { charger, enregistrer } from "../src/memoire.ts";
import { relever } from "../src/surveillance.ts";

function etat(a: number, b: number, tempsDoh: number | null = 10, ns1 = 1): Etat {
  const mesure = lireMesure({ date: 1000, frontaux: { ns1 }, resolveurs: { a, b } }, 1010);
  return { bilan: juger(mesure), mesure, tempsDoh };
}
const OK = etat(1, 1), B_ARRETE = etat(1, 0), PANNE = etat(0, 0, null), MUET = etat(1, 1, null);
const SANS_MESURE: Etat = { bilan: "inconnu", mesure: null, tempsDoh: 10 };

/** Joue un relevé par minute et rend les alertes envoyées, avec la minute de leur envoi */
async function jouer(etats: Etat[], suivi: Suivi = SUIVI_INITIAL, echecs: number[] = [], active: (minute: number) => Maintenance | null = () => null) {
  const envois: { minute: number; alerte: Alerte }[] = [];
  for (const [minute, e] of etats.entries()) {
    suivi = await relever(suivi, {
      chargerEtat: async () => e,
      annoncer: async (alerte) => {
        if (echecs.includes(minute)) throw new Error("Discord en panne");
        envois.push({ minute, alerte });
      },
      enregistrer: async () => {},
      maintenance: { active: () => active(minute), verifierEcheance: async () => {} },
    }, minute * 60);
  }
  return { envois, suivi, resume: envois.map(({ minute, alerte: a }) => `${minute}:${a.type === "incident" ? a.situation.gravite : "ok"}`) };
}

test("situer distingue les cas", () => {
  assert.equal(situer(OK).gravite, "ok");
  assert.deepEqual(situer(B_ARRETE), { gravite: "degrade", hors: ["b"] });
  assert.equal(situer(MUET).gravite, "injoignable");
  assert.equal(situer(SANS_MESURE).gravite, "mesures");
  assert.equal(situer({ ...SANS_MESURE, tempsDoh: null }).gravite, "panne");
  assert.equal(situer(etat(1, 1, 10, 0)).gravite, "panne");
});

test("une panne puis un rétablissement donnent deux alertes, avec la bonne durée", async () => {
  const { envois, resume } = await jouer([OK, PANNE, PANNE, PANNE, PANNE, PANNE, OK, OK, OK, OK]);
  assert.deepEqual(resume, ["3:panne", "8:ok"]);
  assert.deepEqual(envois[1]!.alerte, { type: "retablissement", debut: 60, fin: 360 });
});

test("un incident bref ou un retour bref n'annonce rien", async () => {
  assert.deepEqual((await jouer([PANNE, PANNE, OK, PANNE, PANNE, OK])).resume, []);
  assert.deepEqual((await jouer([PANNE, PANNE, PANNE, OK, OK, PANNE, OK, OK, PANNE])).resume, ["2:panne"]);
});

test("une panne instable est annoncée, et un seul relevé correct ne la termine pas", async () => {
  assert.deepEqual((await jouer([MUET, PANNE, B_ARRETE])).resume, ["2:degrade"]);
  assert.deepEqual((await jouer([PANNE, PANNE, PANNE, B_ARRETE, B_ARRETE, OK, OK, OK])).resume, ["2:panne", "7:ok"]);
});

test("une aggravation est annoncée et garde le début de l'incident", async () => {
  const { envois, resume } = await jouer([B_ARRETE, B_ARRETE, B_ARRETE, PANNE, PANNE, PANNE, OK, OK, OK]);
  assert.deepEqual(resume, ["2:degrade", "5:panne", "8:ok"]);
  assert.deepEqual(envois.map((e) => e.alerte.debut), [0, 0, 0]);
});

test("un envoi raté est retenté", async () => {
  const sortie = mock.method(console, "error", () => {});
  assert.deepEqual((await jouer([PANNE, PANNE, PANNE, PANNE, PANNE], SUIVI_INITIAL, [2, 3])).resume, ["4:panne"]);
  sortie.mock.restore();
});

test("l'incident survit à un redémarrage", async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), "apnn-"));
  t.after(() => rm(dossier, { recursive: true }));
  const fichier = join(dossier, "donnees", "incidents.json");
  assert.deepEqual(await charger(fichier), SUIVI_INITIAL);
  await enregistrer(fichier, (await jouer([PANNE, PANNE, PANNE])).suivi);
  assert.deepEqual((await jouer([PANNE, PANNE, PANNE, OK, OK, OK], await charger(fichier))).resume, ["5:ok"]);

  const sortie = mock.method(console, "error", () => {});
  for (const contenu of ["{", "null", '{"gravite":"panne","hors":[],"debut":null}']) {
    await writeFile(fichier, contenu);
    assert.deepEqual(await charger(fichier), SUIVI_INITIAL);
  }
  sortie.mock.restore();
});

test("composer ne mentionne le rôle que si le résolveur ne répond plus", () => {
  const incident = (e: Etat) => composer({ type: "incident", situation: situer(e), debut: 0 }, e, "42");
  assert.equal(incident(PANNE).content, "<@&42>");
  assert.deepEqual(incident(PANNE).allowed_mentions, { roles: ["42"] });
  assert.equal(incident(B_ARRETE).content, undefined);
  assert.match(incident(B_ARRETE).embeds![0]!.description!, /Hors service : b\.apnn\.fr/);
  const fin = composer({ type: "retablissement", debut: 0, fin: 4500 }, OK, "42");
  assert.equal(fin.content, undefined);
  assert.match(fin.embeds![0]!.description!, /1 h 15/);
});

test("dureeLisible", () => {
  assert.deepEqual([10, 720, 3900, 180000].map(dureeLisible), ["1 min", "12 min", "1 h 05", "2 j 2 h"]);
});

/** Maintenance active avant la minute donnée */
const jusque = (fin: number, coupure: boolean) => (minute: number) =>
  minute < fin ? { debut: 0, fin: fin * 60, coupure, motif: null } : null;
const alertesAvec = async (etats: Etat[], active: ReturnType<typeof jusque>) => (await jouer(etats, SUIVI_INITIAL, [], active)).resume;
const fois = (n: number, e: Etat) => Array<Etat>(n).fill(e);

test("une maintenance sans coupure tait un serveur arrêté, mais pas une panne totale", async () => {
  assert.deepEqual(await alertesAvec([...fois(10, B_ARRETE), ...fois(3, OK)], jusque(20, false)), []);
  assert.deepEqual(await alertesAvec([...fois(5, B_ARRETE), ...fois(3, PANNE), ...fois(3, B_ARRETE)], jusque(20, false)), ["7:panne", "10:degrade"]);
});

test("une maintenance avec coupure tait tout incident, puis la surveillance reprend", async () => {
  assert.deepEqual(await alertesAvec([...fois(10, PANNE), ...fois(3, OK)], jusque(20, true)), []);
  assert.deepEqual(await alertesAvec(fois(10, PANNE), jusque(5, true)), ["7:panne"]);
});

test("le rétablissement d'une panne déjà annoncée est donné pendant la maintenance", async () => {
  const { suivi } = await jouer(fois(3, PANNE));
  assert.deepEqual((await jouer([PANNE, ...fois(3, OK)], suivi, [], jusque(20, true))).resume, ["3:ok"]);
});
