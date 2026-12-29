import { setTimeout as attendre } from "node:timers/promises";
import { EmbedBuilder, type RESTPostAPIChannelMessageJSONBody } from "discord.js";
import { COULEURS } from "./commandes/commande.ts";
import { journaliserErreur } from "./journal.ts";

const FLUX = "https://apnn.fr/blog/rss.xml";
const DELAI_MS = 10_000;
const INTERVALLE_MS = 10 * 60_000;
/** Un article plus ancien n'est pas annoncé : un changement d'adresses du blog ne doit pas tout republier */
const AGE_MAX_MS = 7 * 24 * 3600_000;
const EXTRAIT_MAX = 350;

export interface Article { id: string; titre: string; lien: string; date: number; extrait: string }

const ENTITES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

function decoder(texte: string): string {
  return texte.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (tout, dec?: string, hex?: string, nom?: string) => {
    if (nom) return ENTITES[nom.toLowerCase()] ?? tout;
    const code = dec ? Number(dec) : parseInt(hex!, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : tout;
  });
}

function extraire(html: string): string {
  const paragraphe = /<p>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "";
  const texte = decoder(paragraphe.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
  return texte.length <= EXTRAIT_MAX ? texte : texte.slice(0, EXTRAIT_MAX).replace(/\s+\S*$/, "") + "…";
}

/** Lit le flux produit par Zola. Ce n'est pas un analyseur RSS général. */
export function lireFlux(xml: string): Article[] {
  const articles = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const champ = (nom: string) => decoder(new RegExp(`<${nom}(?:\\s[^>]*)?>([\\s\\S]*?)</${nom}>`).exec(item!)?.[1]?.trim() ?? "");
    const lien = champ("link");
    return { id: champ("guid") || lien, titre: champ("title"), lien, date: Date.parse(champ("pubDate")), extrait: extraire(champ("description")) };
  });
  // Un flux vide ou inattendu ne doit pas passer pour un blog sans article
  if (!articles.length || articles.some((a) => !a.titre || !a.lien.startsWith("https://apnn.fr/"))) throw new Error("Flux RSS inattendu");
  return articles;
}

export async function chargerFlux(): Promise<Article[]> {
  const r = await fetch(FLUX, { signal: AbortSignal.timeout(DELAI_MS) });
  if (!r.ok) throw new Error(`Flux RSS : HTTP ${r.status}`);
  return lireFlux(await r.text());
}

export function composerArticle({ titre, lien, date, extrait }: Article, role?: string): RESTPostAPIChannelMessageJSONBody {
  const embed = new EmbedBuilder()
    .setAuthor({ name: "Blog de l'APNN", url: "https://apnn.fr/blog/" })
    .setTitle(titre.slice(0, 256)).setURL(lien).setColor(COULEURS.vert);
  if (extrait) embed.setDescription(extrait);
  if (!Number.isNaN(date)) embed.setTimestamp(date);
  return {
    ...(role ? { content: `<@&${role}>` } : {}),
    embeds: [embed.toJSON()],
    allowed_mentions: role ? { roles: [role] } : { parse: [] },
  };
}

export interface MoyensBlog {
  chargerFlux(): Promise<Article[]>;
  publier(article: Article): Promise<void>;
  enregistrer(vus: string[]): Promise<void>;
}

/** `vus` vaut `null` au tout premier lancement : les articles déjà en ligne sont alors retenus sans être annoncés */
export async function releverBlog(vus: string[] | null, moyens: MoyensBlog, maintenant = Date.now()): Promise<string[] | null> {
  const retenir = async (nouveaux: string[]) => {
    try {
      await moyens.enregistrer(nouveaux);
    } catch (erreur) {
      journaliserErreur("Enregistrement des articles annoncés", erreur);
    }
    return nouveaux;
  };

  let articles: Article[];
  try {
    articles = await moyens.chargerFlux();
  } catch (erreur) {
    journaliserErreur("Lecture du blog", erreur);
    return vus;
  }
  if (!vus) return retenir(articles.map((a) => a.id));

  // Le flux va du plus récent au plus ancien, les annonces se font dans l'ordre de parution
  for (const article of articles.toReversed()) {
    if (vus.includes(article.id)) continue;
    if (!(maintenant - article.date > AGE_MAX_MS)) {
      try {
        await moyens.publier(article);
      } catch (erreur) {
        // L'article reste non vu : il sera retenté au prochain relevé
        journaliserErreur("Annonce d'un article", erreur);
        return vus;
      }
    }
    vus = await retenir([...vus, article.id]);
  }
  return vus;
}

export async function suivreBlog(vus: string[] | null, moyens: MoyensBlog): Promise<never> {
  for (;;) {
    vus = await releverBlog(vus, moyens);
    await attendre(INTERVALLE_MS);
  }
}
