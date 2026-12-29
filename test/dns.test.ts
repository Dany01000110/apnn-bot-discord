import assert from "node:assert/strict";
import { test } from "node:test";
import { decoderReponse, encoderQuestion, lireNom, verdict } from "../src/dns.ts";

const nom = (n: string) => Buffer.concat([...n.split(".").map((l) => Buffer.from([l.length, ...Buffer.from(l)])), Buffer.from([0])]);

/** Réponse à une question A, avec des enregistrements A et des codes EDE */
function reponse(code: number, adresses: number[][], ede: number[] = []): Buffer {
  const options = ede.flatMap((c) => [0, 15, 0, 2, c >> 8, c & 255]);
  return Buffer.concat([
    Buffer.from([0, 0, 0x81, 0xa0 | code, 0, 1, 0, adresses.length, 0, 0, 0, 1]),
    nom("exemple.fr"), Buffer.from([0, 1, 0, 1]),
    ...adresses.map((a) => Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 1, 44, 0, 4, ...a])),
    Buffer.from([0, 0, 41, 4, 208, 0, 0, 0, 0, 0, options.length, ...options]),
  ]);
}

test("lireNom normalise les saisies", () => {
  assert.equal(lireNom(" APNN.fr. ")?.nom, "apnn.fr");
  assert.equal(lireNom("https://apnn.fr/blog/?a=1")?.nom, "apnn.fr");
  assert.equal(lireNom("élysée.fr")?.nom, "xn--lyse-9oad.fr");
  assert.deepEqual(lireNom("192.0.2.1"), { nom: "1.2.0.192.in-addr.arpa", inverse: true });
  assert.equal(lireNom("2001:db8::1")?.nom, "1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa");
});

test("lireNom refuse les saisies invalides", () => {
  for (const s of ["", "a b", "a..fr", "300.1.1.1", "zz::1::2", "`x`.fr", "a".repeat(64) + ".fr"]) assert.equal(lireNom(s), null, s);
});

test("encoderQuestion écrit le nom et le type", () => {
  const q = encoderQuestion("apnn.fr", "CAA");
  assert.deepEqual(q.subarray(12, 25), Buffer.concat([nom("apnn.fr"), Buffer.from([1, 1, 0, 1])]));
});

test("decoderReponse lit les adresses, le TTL et DNSSEC", () => {
  const r = decoderReponse(reponse(0, [[192, 0, 2, 1]]));
  assert.deepEqual(r.reponses, [{ nom: "exemple.fr", type: "A", ttl: 300, valeur: "192.0.2.1" }]);
  assert.equal(r.valide, true);
});

test("verdict distingue blocage, nom inexistant et échecs", () => {
  const v = (...a: Parameters<typeof reponse>) => verdict(decoderReponse(reponse(...a)));
  assert.equal(v(0, [[1, 2, 3, 4]]), "trouve");
  assert.equal(v(0, []), "vide");
  assert.equal(v(3, [], [17]), "bloque");
  assert.equal(v(3, []), "inexistant");
  assert.equal(v(5, []), "refus");
  assert.equal(v(2, [], [6]), "bogus");
  assert.equal(v(2, []), "echec");
});

test("decoderReponse refuse une réponse tronquée ou en boucle", () => {
  assert.throws(() => decoderReponse(reponse(0, [[1, 2, 3, 4]]).subarray(0, 40)), RangeError);
  assert.throws(() => decoderReponse(Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0xc0, 12])), RangeError);
});
