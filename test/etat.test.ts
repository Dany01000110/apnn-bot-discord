import assert from "node:assert/strict";
import { test } from "node:test";
import { juger, lireMesure } from "../src/etat.ts";
import { presenterEtat } from "../src/commandes/status.ts";

const mesure = (frontaux: object, resolveurs: object, age = 10) => lireMesure({ date: 1000, frontaux, resolveurs }, 1000 + age);

test("juger suit les règles de la page /status", () => {
  assert.equal(juger(mesure({ ns1: 1 }, { a: 1, b: 1 })), "ok");
  assert.equal(juger(mesure({ ns1: 1 }, { a: 1, b: 0 })), "degrade");
  assert.equal(juger(mesure({ ns1: 0 }, { a: 1, b: 1 })), "panne");
  assert.equal(juger(mesure({ ns1: 1 }, { a: 0, b: 0 })), "panne");
  assert.equal(juger(mesure({ ns1: 1 }, { a: 1 }, 301)), "inconnu");
  assert.equal(juger(null), "inconnu");
});

test("lireMesure refuse un contenu inattendu", () => {
  for (const j of [null, "x", {}, { date: 1, frontaux: {}, resolveurs: {} }]) assert.equal(lireMesure(j, 1), null);
});

test("presenterEtat signale un DoH muet malgré des serveurs en marche", () => {
  const m = mesure({ ns1: 1 }, { a: 1 });
  assert.match(presenterEtat({ bilan: "ok", mesure: m, tempsDoh: null }).toJSON().title!, /injoignables depuis le bot/);
  assert.match(presenterEtat({ bilan: "ok", mesure: m, tempsDoh: 12 }).toJSON().title!, /Tous les serveurs/);
  assert.doesNotThrow(() => presenterEtat({ bilan: "inconnu", mesure: null, tempsDoh: null }).toJSON());
});
