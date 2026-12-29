import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { juger, lireMesure, type Etat } from "../src/etat.ts";
import { chargerStatut, enregistrerStatut } from "../src/memoire.ts";
import { MessageStatut, type Emplacement } from "../src/statut.ts";

const MINUTE = 60_000;
function etat(b: number, tempsDoh = 10): Etat {
  const mesure = lireMesure({ date: 1000, frontaux: { ns1: 1 }, resolveurs: { a: 1, b } }, 1010);
  return { bilan: juger(mesure), mesure, tempsDoh };
}
function preparer(emplacement: Emplacement | null = null) {
  const m = { actions: [] as string[], supprime: false, panne: false, disque: null as Emplacement | null, n: 0 };
  const noter = (a: string) => { if (m.panne) throw new Error("Discord en panne"); m.actions.push(a); };
  const statut = new MessageStatut(emplacement, "salon", {
    publier: async () => { noter("publier"); m.supprime = false; return `m${++m.n}`; },
    modifier: async (id) => { noter(`modifier ${id}`); return !m.supprime; },
    enregistrer: async (e) => { m.disque = e; },
  });
  return { m, statut };
}

test("sans message connu, l'état est publié puis modifié sur place", async () => {
  const { m, statut } = preparer();
  await statut.actualiser(etat(1), null, 0);
  assert.deepEqual(m.disque, { salon: "salon", message: "m1" });
  await statut.actualiser(etat(1, 99), null, MINUTE);
  assert.deepEqual(m.actions, ["publier"]);
  await statut.actualiser(etat(0), null, 2 * MINUTE);
  await statut.actualiser(etat(0), null, 7 * MINUTE);
  await statut.actualiser(etat(0), { debut: 0, fin: 9, coupure: false, motif: null }, 8 * MINUTE);
  assert.deepEqual(m.actions, ["publier", "modifier m1", "modifier m1", "modifier m1"]);
});

test("au redémarrage, le message existant est repris, sauf s'il a disparu ou si le salon a changé", async () => {
  const present = preparer({ salon: "salon", message: "m9" });
  await present.statut.actualiser(etat(1), null, 0);
  assert.deepEqual(present.m.actions, ["modifier m9"]);
  const absent = preparer({ salon: "salon", message: "m9" });
  absent.m.supprime = true;
  await absent.statut.actualiser(etat(1), null, 0);
  assert.deepEqual(absent.m.actions, ["modifier m9", "publier"]);
  const ailleurs = preparer({ salon: "ancien", message: "m9" });
  await ailleurs.statut.actualiser(etat(1), null, 0);
  assert.deepEqual(ailleurs.m.actions, ["publier"]);
});

test("un échec est retenté au relevé suivant, sans doublon", async () => {
  const sortie = mock.method(console, "error", () => {});
  const { m, statut } = preparer({ salon: "salon", message: "m9" });
  m.panne = true;
  await assert.doesNotReject(statut.actualiser(etat(1), null, 0));
  m.panne = false;
  await statut.actualiser(etat(1), null, MINUTE);
  assert.deepEqual(m.actions, ["modifier m9"]);
  sortie.mock.restore();
});

test("l'emplacement du message survit à un redémarrage", async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), "apnn-"));
  t.after(() => rm(dossier, { recursive: true }));
  const fichier = join(dossier, "statut.json");
  assert.equal(await chargerStatut(fichier), null);
  await enregistrerStatut(fichier, { salon: "1", message: "2" });
  assert.deepEqual(await chargerStatut(fichier), { salon: "1", message: "2" });
});
