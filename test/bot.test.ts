import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { presenterLookup } from "../src/commandes/lookup.ts";
import type { Resultat } from "../src/dns.ts";
import { journaliserErreur } from "../src/journal.ts";
import { creerLimite } from "../src/limite.ts";

test("presenterLookup reste dans les limites de Discord et dans son bloc de code", () => {
  const r: Resultat = {
    code: 0, valide: false, ede: [], temps: 1,
    reponses: Array.from({ length: 50 }, () => ({ nom: "x.fr", type: "TXT", ttl: 1, valeur: "```@everyone\n" + "a".repeat(3000) })),
  };
  const { description } = presenterLookup("x.fr", "TXT", r).toJSON();
  assert.ok(description!.length <= 4096);
  assert.equal(description!.match(/```/g)!.length, 2);
  assert.match(description!, /non affiché/);
});

test("journaliserErreur n'écrit ni message ni contenu", () => {
  const sortie = mock.method(console, "error", () => {});
  journaliserErreur("Test", Object.assign(new Error("secret.fr"), { code: 50035, requestBody: "secret.fr" }));
  assert.deepEqual(sortie.mock.calls[0]!.arguments, ["Test : Error (50035)"]);
  sortie.mock.restore();
});

test("creerLimite espace les commandes d'un même membre", () => {
  let t = 0;
  const autoriser = creerLimite(3000, () => t);
  assert.equal(autoriser("a"), true);
  assert.equal(autoriser("a"), false);
  assert.equal(autoriser("b"), true);
  t = 3000;
  assert.equal(autoriser("a"), true);
});
