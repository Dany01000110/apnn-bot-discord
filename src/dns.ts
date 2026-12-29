// Client DNS over HTTPS. Porté de static/lookup.js du dépôt apnn/site : le bot et la page donnent le même diagnostic.
const ADRESSE = "https://dns.apnn.fr/dns-query?dns=";
const DELAI_MS = 5000;

export const TYPES = {
  A: 1, NS: 2, CNAME: 5, SOA: 6, PTR: 12, MX: 15, TXT: 16, AAAA: 28, SRV: 33, DNAME: 39, DS: 43, RRSIG: 46,
  DNSKEY: 48, SVCB: 64, HTTPS: 65, CAA: 257,
} as const;
export type TypeDns = keyof typeof TYPES;

const CODES = ["NOERROR", "FORMERR", "SERVFAIL", "NXDOMAIN", "NOTIMP", "REFUSED"];
const PARAMETRES = ["mandatory", "alpn", "no-default-alpn", "port", "ipv4hint", "ech", "ipv6hint"];
const OPT = 41, NSID = 3, EDE = 15;

export interface Enregistrement { nom: string; type: string; ttl: number; valeur: string }
export interface Reponse {
  code: number;
  /** Réponse validée par DNSSEC (bit AD) */
  valide: boolean;
  reponses: Enregistrement[];
  ede: { code: number; texte: string }[];
  resolveur?: string;
}
export interface Resultat extends Reponse { temps: number; frontal?: string }
export type Verdict = "trouve" | "vide" | "bloque" | "inexistant" | "refus" | "bogus" | "echec";

export function nomCode(code: number): string {
  return CODES[code] ?? String(code);
}

/** Nom à interroger. Une adresse IP devient son nom inverse. `null` si la saisie est invalide. */
export function lireNom(saisie: string): { nom: string; inverse: boolean } | null {
  let s = saisie.trim();
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = new URL(s.replace(/^[^:]+/, "http")).hostname;
    s = s.replace(/^\[(.*)\]$/, "$1");
    if (s === ".") return { nom: s, inverse: false };
    if (/^\d+(\.\d+){3}$/.test(s)) {
      const octets = s.split(".").map(Number);
      if (octets.some((o) => o > 255)) return null;
      return { nom: octets.reverse().join(".") + ".in-addr.arpa", inverse: true };
    }
    if (s.includes(":")) {
      const [debut = [], fin = []] = new URL(`http://[${s}]`).hostname.slice(1, -1).split("::")
        .map((c) => (c ? c.split(":") : []));
      const zeros = new Array<string>(8 - debut.length - fin.length).fill("0");
      const chiffres = [...debut, ...zeros, ...fin].map((g) => g.padStart(4, "0")).join("");
      return { nom: [...chiffres].reverse().join(".") + ".ip6.arpa", inverse: true };
    }
    // URL convertit les noms accentués en punycode, mais prendrait « 10.example » pour une adresse
    s = /^[\x00-\x7f]*$/.test(s) ? s.toLowerCase() : new URL("http://" + s).hostname;
  } catch {
    return null;
  }
  s = s.replace(/\.$/, "");
  if (s.length > 253 || !/^([a-z0-9_-]{1,63}\.)*[a-z0-9_-]{1,63}$/.test(s)) return null;
  return { nom: s, inverse: false };
}

export function encoderQuestion(nom: string, type: TypeDns): Buffer {
  const labels = nom === "." ? [] : nom.split(".");
  const n = TYPES[type];
  return Buffer.from([
    // Récursion demandée et bit AD, pour savoir si la réponse est validée
    0, 0, 1, 0x20, 0, 1, 0, 0, 0, 0, 0, 1,
    ...labels.flatMap((l) => [l.length, ...Buffer.from(l, "ascii")]),
    0, n >> 8, n & 255, 0, 1,
    // EDNS, avec l'option NSID qui demande le nom du résolveur
    0, 0, OPT, 4, 208, 0, 0, 0, 0, 0, 4, 0, NSID, 0, 0,
  ]);
}

class Lecteur {
  position = 0;
  private readonly tampon: Buffer;
  constructor(tampon: Buffer) { this.tampon = tampon; }

  octets(n: number): Buffer {
    if (n < 0 || this.position + n > this.tampon.length) throw new RangeError("Réponse DNS tronquée");
    this.position += n;
    return this.tampon.subarray(this.position - n, this.position);
  }
  u8(): number { return this.octets(1).readUInt8(); }
  u16(): number { return this.octets(2).readUInt16BE(); }
  u32(): number { return this.octets(4).readUInt32BE(); }

  nom(): string {
    const labels: string[] = [];
    let suite: number | null = null;
    let sauts = 0;
    for (;;) {
      const n = this.u8();
      if (n >= 192) {
        const cible = ((n & 63) << 8) | this.u8();
        suite ??= this.position;
        if (++sauts > 64) throw new RangeError("Boucle de compression DNS");
        this.position = cible;
      } else if (n) {
        labels.push(Array.from(this.octets(n), (c) => {
          if (c === 46 || c === 92) return "\\" + String.fromCharCode(c);
          return c > 32 && c < 127 ? String.fromCharCode(c) : "\\" + String(c).padStart(3, "0");
        }).join(""));
      } else break;
    }
    if (suite !== null) this.position = suite;
    return labels.join(".") || ".";
  }
}

function ipv6(octets: Buffer): string {
  return new URL(`http://[${octets.toString("hex").match(/.{4}/g)!.join(":")}]`).hostname.slice(1, -1);
}

function decouper(octets: Buffer, n: number): Buffer[] {
  const liste: Buffer[] = [];
  for (let i = 0; i < octets.length; i += n) liste.push(octets.subarray(i, i + n));
  return liste;
}

function parametre(cle: number, l: Lecteur, n: number): string {
  const nom = PARAMETRES[cle] ?? "key" + cle;
  const fin = l.position + n;
  const liste: (string | number)[] = [];
  if (!n) return nom;
  if (cle === 0) while (l.position < fin) { const c = l.u16(); liste.push(PARAMETRES[c] ?? "key" + c); }
  else if (cle === 1) while (l.position < fin) liste.push(l.octets(l.u8()).toString());
  else if (cle === 3) liste.push(l.u16());
  else if (cle === 4) liste.push(...decouper(l.octets(n), 4).map((a) => a.join(".")));
  else if (cle === 6) liste.push(...decouper(l.octets(n), 16).map(ipv6));
  else liste.push(l.octets(n).toString(cle === 5 ? "base64" : "hex"));
  return `${nom}=${liste.join(",")}`;
}

function valeur(type: number, l: Lecteur, n: number): string {
  const fin = l.position + n;
  const morceaux: (string | number)[] = [];
  switch (type) {
    case TYPES.A: return l.octets(4).join(".");
    case TYPES.AAAA: return ipv6(l.octets(16));
    case TYPES.NS: case TYPES.CNAME: case TYPES.PTR: case TYPES.DNAME: return l.nom();
    case TYPES.MX: return `${l.u16()} ${l.nom()}`;
    case TYPES.SRV: return [l.u16(), l.u16(), l.u16(), l.nom()].join(" ");
    case TYPES.SOA: return [l.nom(), l.nom(), l.u32(), l.u32(), l.u32(), l.u32(), l.u32()].join(" ");
    case TYPES.DS: return [l.u16(), l.u8(), l.u8(), l.octets(n - 4).toString("hex")].join(" ");
    case TYPES.DNSKEY: return [l.u16(), l.u8(), l.u8(), l.octets(n - 4).toString("base64")].join(" ");
    case TYPES.TXT:
      while (l.position < fin) morceaux.push(`"${l.octets(l.u8()).toString().replace(/["\\]/g, "\\$&")}"`);
      return morceaux.join(" ");
    case TYPES.CAA:
      morceaux.push(l.u8(), l.octets(l.u8()).toString());
      morceaux.push(`"${l.octets(fin - l.position).toString()}"`);
      return morceaux.join(" ");
    case TYPES.SVCB: case TYPES.HTTPS:
      morceaux.push(l.u16(), l.nom());
      while (l.position < fin) morceaux.push(parametre(l.u16(), l, l.u16()));
      return morceaux.join(" ");
    default: return `\\# ${n} ${l.octets(n).toString("hex")}`;
  }
}

function nomType(n: number): string {
  return Object.entries(TYPES).find(([, v]) => v === n)?.[0] ?? "TYPE" + n;
}

export function decoderReponse(tampon: Buffer): Reponse {
  const l = new Lecteur(tampon);
  l.u16();
  const drapeaux = l.u16();
  const questions = l.u16();
  const sections = [l.u16(), l.u16(), l.u16()];
  const r: Reponse = { code: drapeaux & 15, valide: Boolean(drapeaux & 32), reponses: [], ede: [] };
  for (let i = 0; i < questions; i++) { l.nom(); l.u32(); }
  sections.forEach((nombre, section) => {
    for (let i = 0; i < nombre; i++) {
      const nom = l.nom();
      const type = l.u16();
      l.u16();
      const ttl = l.u32();
      const n = l.u16();
      const fin = l.position + n;
      if (type === OPT) {
        while (l.position < fin) {
          const option = l.u16();
          const donnees = l.octets(l.u16());
          if (option === NSID) r.resolveur = donnees.toString();
          if (option === EDE) r.ede.push({ code: donnees.readUInt16BE(), texte: donnees.subarray(2).toString() });
        }
      } else if (section === 0) {
        r.reponses.push({ nom, type: nomType(type), ttl, valeur: valeur(type, l, n) });
      }
      l.position = fin;
    }
  });
  return r;
}

export function verdict(r: Reponse): Verdict {
  const ede = (debut: number, fin: number) => r.ede.some((e) => e.code >= debut && e.code <= fin);
  if (r.code === 0) return r.reponses.length ? "trouve" : "vide";
  if (r.code === 3) return ede(17, 17) ? "bloque" : "inexistant";
  if (r.code === 5) return "refus";
  return ede(6, 12) ? "bogus" : "echec";
}

export async function interroger(nom: string, type: TypeDns): Promise<Resultat> {
  const debut = performance.now();
  const reponse = await fetch(ADRESSE + encoderQuestion(nom, type).toString("base64url"), {
    headers: { accept: "application/dns-message" },
    signal: AbortSignal.timeout(DELAI_MS),
  });
  if (!reponse.ok) throw new Error(`DoH : HTTP ${reponse.status}`);
  const tampon = Buffer.from(await reponse.arrayBuffer());
  const temps = Math.round(performance.now() - debut);
  return { ...decoderReponse(tampon), temps, frontal: reponse.headers.get("apnn-frontal") ?? undefined };
}
