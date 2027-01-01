import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { composerArticle, lireFlux, releverBlog, type Article } from "../src/blog.ts";
import { GUIDES, presenterGuide } from "../src/commandes/configuration.ts";

const item = (n: number, description = "&lt;p&gt;Texte&lt;/p&gt;") => `<item><title>L&#39;article ${n} &amp; suite</title>
  <pubDate>Tue, 29 Dec 2026 18:00:00 +0100</pubDate><link>https://apnn.fr/blog/${n}/</link><guid>https://apnn.fr/blog/${n}/</guid>
  <description xml:base="https://apnn.fr/blog/${n}/">${description}</description></item>`;
const flux = (...items: string[]) => `<rss><channel><title>APNN - Blog</title><link>https://apnn.fr/blog/</link>${items.join("")}</channel></rss>`;

test("lireFlux lit le titre, la date et le premier paragraphe", () => {
  const [a] = lireFlux(flux(item(1, "&lt;p&gt;Voir &lt;a href=&quot;x&quot;&gt;l&#39;aide&lt;/a&gt; :\n1 &amp;lt; 2&lt;/p&gt;&lt;p&gt;Suite&lt;/p&gt;")));
  assert.deepEqual(a, {
    id: "https://apnn.fr/blog/1/", titre: "L'article 1 & suite", lien: "https://apnn.fr/blog/1/",
    date: Date.UTC(2026, 11, 29, 17), extrait: "Voir l'aide : 1 < 2",
  });
});

test("lireFlux refuse un flux vide ou étranger", () => {
  assert.throws(() => lireFlux("<html></html>"));
  assert.throws(() => lireFlux(flux()));
  assert.throws(() => lireFlux(flux(item(1)).replaceAll("apnn.fr", "exemple.fr")));
});

test("composerArticle coupe l'extrait et ne mentionne que le rôle choisi", () => {
  const [a] = lireFlux(flux(item(1, `&lt;p&gt;${"mot ".repeat(300)}&lt;/p&gt;`)));
  assert.ok(a!.extrait.length <= 351 && a!.extrait.endsWith("mot…"));
  assert.deepEqual(composerArticle(a!, "42").allowed_mentions, { roles: ["42"] });
  assert.equal(composerArticle(a!).content, undefined);
  assert.deepEqual(composerArticle(a!).allowed_mentions, { parse: [] });
});

const JOUR = 24 * 3600_000;
const article = (n: number, date = 100 * JOUR): Article => ({ id: String(n), titre: `Article ${n}`, lien: `https://apnn.fr/blog/${n}/`, date, extrait: "" });

async function relever(vus: string[] | null, articles: Article[] | null, echec?: string) {
  const publies: string[] = [], ecrits: string[][] = [];
  const suite = await releverBlog(vus, {
    chargerFlux: async () => { if (!articles) throw new Error("hors ligne"); return articles; },
    publier: async (a) => { if (a.id === echec) throw new Error("Discord en panne"); publies.push(a.id); },
    enregistrer: async (v) => { ecrits.push(v); },
  }, 101 * JOUR);
  return { publies, suite, ecrits };
}

test("le premier lancement n'annonce rien", async () => {
  assert.deepEqual(await relever(null, [article(2), article(1)]), { publies: [], suite: ["2", "1"], ecrits: [["2", "1"]] });
});

test("les nouveaux articles sont annoncés une fois, dans l'ordre de parution", async () => {
  const { publies, suite } = await relever(["1"], [article(3), article(2), article(1)]);
  assert.deepEqual(publies, ["2", "3"]);
  assert.deepEqual((await relever(suite, [article(3), article(2), article(1)])).publies, []);
});

test("un article ancien est retenu sans être annoncé", async () => {
  const { publies, suite } = await relever(["1"], [article(2, 90 * JOUR), article(1)]);
  assert.deepEqual([publies, suite], [[], ["1", "2"]]);
});

test("un échec du flux ou de Discord est retenté sans rien perdre", async () => {
  const sortie = mock.method(console, "error", () => {});
  assert.equal((await relever(null, null)).suite, null);
  assert.deepEqual((await relever(["1"], null)).suite, ["1"]);
  const { publies, suite } = await relever(["1"], [article(3), article(2), article(1)], "3");
  assert.deepEqual([publies, suite], [["2"], ["1", "2"]]);
  sortie.mock.restore();
});

test("chaque guide de /config tient dans un message", () => {
  for (const guide of Object.values(GUIDES)) {
    const { embeds, components } = presenterGuide(guide);
    assert.doesNotThrow(() => [...embeds, ...components].map((e) => e.toJSON()), guide.nom);
  }
});
