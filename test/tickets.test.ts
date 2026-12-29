import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import type { ButtonInteraction, ChatInputCommandInteraction, ModalSubmitInteraction, StringSelectMenuInteraction } from "discord.js";
import { composerPanneau, composerTicket, creerFormulaire, creerTicket } from "../src/commandes/ticket.ts";
import type { Resultat } from "../src/dns.ts";
import { chargerTickets, enregistrerTickets } from "../src/memoire.ts";
import { dateIdentifiant } from "../src/salon-tickets.ts";
import { CATEGORIES, GestionTickets, type Categorie, type Registre } from "../src/tickets.ts";

const JOUR = 24 * 3600_000;
const BLOQUE = { code: 3, reponses: [], ede: [{ code: 17, texte: "" }] } as unknown as Resultat;
const NORMAL = { code: 0, reponses: [{}], ede: [] } as unknown as Resultat;

function preparer(equipe = true, dns: () => Promise<Resultat> = async () => BLOQUE) {
  const m = {
    t: 0, echec: "", actions: [] as string[], disque: null as Registre | null,
    activite: new Map<string, number | null>(), panneaux: 0, fils: 0, panneauEnPanne: false, actualises: [] as string[], messages: [] as unknown[],
  };
  const noter = (action: string, ...details: string[]) => {
    if (m.echec === action) throw new Error("Discord en panne");
    m.actions.push([action, ...details].join(" "));
  };
  const gestion = new GestionTickets({ prochain: 1, tickets: [] }, {
    creerFil: async () => { noter("creer"); const fil = `fil${++m.fils}`; m.activite.set(fil, m.t); return fil; },
    ajouterMembre: async (fil, membre) => noter("ajouter", fil, membre),
    poster: async (fil, message) => { noter("poster", fil, message.content ?? ""); m.messages.push(message); },
    verrouiller: async (fil, v) => noter(v ? "verrouiller" : "deverrouiller", fil),
    supprimer: async (fil) => noter("supprimer", fil),
    derniereActivite: async (fil) => m.activite.get(fil) ?? null,
  }, async (r) => { m.disque = r; }, () => m.t);
  const commande = creerTicket({
    gestion, equipe: "77", estDeLEquipe: async () => equipe,
    publierPanneau: async () => { m.panneaux++; }, interroger: dns,
    actualiserPanneau: async (id) => { if (m.panneauEnPanne) throw new Error("Discord en panne"); m.actualises.push(id); },
  });
  const reponses: string[] = [];
  const base = (fil: string) => ({
    user: { id: "42" }, channelId: fil, deferReply: async () => {}, deferUpdate: async () => {},
    editReply: async (r: string | object) => { reponses.push(typeof r === "string" ? r : JSON.stringify(r)); },
    followUp: async (r: { content: string }) => { reponses.push(r.content); },
    showModal: async (f: { toJSON(): { custom_id: string } }) => { reponses.push(f.toJSON().custom_id); },
  });
  return {
    m, gestion, reponses,
    soumettre: (categorie: Categorie, champs: Record<string, string>, membre = "42") => commande.formulaire!({
      ...base("salon"), user: { id: membre }, customId: `ticket:envoyer:${categorie}`,
      fields: {
        getTextInputValue: (id: string) => champs[id] ?? "",
        getStringSelectValues: (id: string) => (champs[id] ? [champs[id]] : []),
      },
    } as unknown as ModalSubmitInteraction),
    choisir: (sujet: string) => commande.menu!({
      ...base("salon"), customId: "ticket:sujet", values: [sujet], message: { id: "panneau" },
    } as unknown as StringSelectMenuInteraction),
    cliquer: (action: string, fil: string) => commande.bouton!({
      ...base(fil), customId: `ticket:${action}`, message: { embeds: [{ title: "x" }] },
    } as unknown as ButtonInteraction),
    lancer: (action: string, fil = "salon", options: Record<string, unknown> = {}) => commande.executer({
      ...base(fil), options: {
        getSubcommand: () => action, getString: (n: string) => options[n] ?? null,
        getInteger: (n: string) => options[n], getUser: (n: string) => options[n],
      },
    } as unknown as ChatInputCommandInteraction),
  };
}

test("un faux positif bloqué ouvre un fil privé avec le membre", async () => {
  const { m, soumettre, reponses } = preparer();
  await soumettre("faux-positif", { domaine: "https://WWW.exemple.fr/page", description: "Page blanche" });
  assert.deepEqual(m.actions, ["creer", "ajouter fil1 42", "poster fil1 <@42> <@&77>"]);
  assert.equal(m.disque!.tickets[0]!.domaine, "www.exemple.fr");
  assert.ok(!JSON.stringify(m.disque).includes("42"));
  assert.match(reponses.at(-1)!, /<#fil1>/);
});

test("un nom non bloqué ou invalide n'ouvre pas de ticket, une panne du DNS si", async () => {
  const normal = preparer(true, async () => NORMAL);
  await normal.soumettre("faux-positif", { domaine: "exemple.fr" });
  assert.match(normal.reponses[0]!, /non bloqué/);
  for (const domaine of ["pas valide", "1.1.1.1", ".", "localhost"]) await normal.soumettre("faux-positif", { domaine });
  assert.deepEqual(normal.m.actions, []);
  const panne = preparer(true, async () => { throw new Error("muet"); });
  await panne.soumettre("faux-positif", { domaine: "exemple.fr" });
  assert.equal(panne.gestion.ouverts().length, 1);
});

test("les ouvertures sont espacées pour un membre, et numérotées sans doublon", async () => {
  const { gestion, soumettre, reponses } = preparer();
  await Promise.all([soumettre("technique", { description: "a" }, "1"), soumettre("technique", { description: "b" }, "2")]);
  await soumettre("technique", { description: "c" }, "1");
  assert.match(reponses.at(-1)!, /Patientez/);
  assert.deepEqual(gestion.ouverts().map((t) => t.numero), [1, 2]);
});

test("une ouverture incomplète ne laisse ni fil ni ticket", async () => {
  const { m, gestion, soumettre } = preparer();
  m.echec = "poster";
  await assert.rejects(soumettre("technique", { description: "a" }));
  assert.equal(m.actions.at(-1), "supprimer fil1");
  assert.deepEqual(gestion.ouverts(), []);
});

test("fermer verrouille le fil une seule fois, rouvrir le rend", async () => {
  const { m, gestion, soumettre, cliquer, lancer, reponses } = preparer();
  await soumettre("technique", { description: "a" });
  await Promise.all([cliquer("fermer", "fil1"), lancer("fermer", "fil1", { motif: "Réglé" })]);
  assert.equal(m.actions.filter((a) => a === "verrouiller fil1").length, 1);
  await cliquer("fermer", "fil1");
  assert.match(reponses.at(-1)!, /est fermé/);
  await lancer("rouvrir", "salon", { numero: 1 });
  assert.equal(gestion.ouverts().length, 1);
  await lancer("rouvrir", "salon", { numero: 1 });
  assert.match(reponses.at(-1)!, /Aucun ticket fermé/);
});

test("les actions de l'équipe sont refusées aux autres", async () => {
  const { m, soumettre, cliquer, lancer, reponses } = preparer(false);
  await soumettre("technique", { description: "a" });
  const avant = m.actions.length;
  for (const action of ["ajouter", "rouvrir", "liste", "panneau"]) {
    await lancer(action, "fil1", { numero: 1, membre: { id: "9" } });
    assert.match(reponses.at(-1)!, /réservée à l'équipe/);
  }
  await cliquer("prendre", "fil1");
  assert.match(reponses.at(-1)!, /réservé à l'équipe/);
  assert.equal(m.actions.length, avant);
  assert.equal(m.panneaux, 0);
});

test("l'équipe prend en charge, vérifie, ajoute, liste et publie le panneau", async () => {
  const { m, soumettre, cliquer, lancer, reponses } = preparer();
  await soumettre("faux-positif", { domaine: "exemple.fr", description: "a" });
  await cliquer("prendre", "fil1");
  assert.match(reponses.at(-1)!, /Pris en charge par.*<@42>/);
  assert.ok(!reponses.at(-1)!.includes("ticket:prendre"));
  await cliquer("verifier", "fil1");
  assert.match(m.actions.at(-1)!, /exemple\.fr.*bloqué par nos listes/);
  await lancer("ajouter", "fil1", { membre: { id: "9" } });
  assert.ok(m.actions.includes("ajouter fil1 9"));
  await lancer("liste");
  assert.match(reponses.at(-1)!, /0001 · Faux positif · <#fil1>/);
  await lancer("panneau");
  assert.equal(m.panneaux, 1);
});

test("l'entretien ferme les tickets inactifs, puis les supprime 30 jours après", async () => {
  const { m, gestion, soumettre } = preparer();
  await soumettre("technique", { description: "a" });
  m.t = 14 * JOUR - 1;
  await gestion.entretenir();
  assert.equal(gestion.ouverts().length, 1);
  m.t = 14 * JOUR;
  await gestion.entretenir();
  assert.equal(gestion.ouverts().length, 0);
  m.t = 44 * JOUR - 1;
  await gestion.entretenir();
  assert.equal(m.disque!.tickets.length, 1);
  m.t = 44 * JOUR;
  const sortie = mock.method(console, "error", () => {});
  m.echec = "supprimer";
  await gestion.entretenir();
  assert.equal(m.disque!.tickets.length, 1);
  sortie.mock.restore();
  m.echec = "";
  await gestion.entretenir();
  assert.deepEqual(m.disque, { prochain: 2, tickets: [] });
});

test("un fil supprimé à la main est oublié", async () => {
  const { m, gestion, soumettre } = preparer();
  await soumettre("technique", { description: "a" });
  m.activite.set("fil1", null);
  await gestion.entretenir();
  assert.deepEqual(m.disque!.tickets, []);
});

test("les tickets survivent à un redémarrage", async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), "apnn-"));
  t.after(() => rm(dossier, { recursive: true }));
  const fichier = join(dossier, "tickets.json");
  assert.deepEqual(await chargerTickets(fichier), { prochain: 1, tickets: [] });
  const registre: Registre = { prochain: 3, tickets: [{ numero: 2, fil: "1", categorie: "technique", domaine: null, ouvert: 5, clos: null }] };
  await enregistrerTickets(fichier, registre);
  assert.deepEqual(await chargerTickets(fichier), registre);
  const sortie = mock.method(console, "error", () => {});
  await writeFile(fichier, '{"prochain":3,"tickets":[{}]}');
  assert.deepEqual(await chargerTickets(fichier), { prochain: 1, tickets: [] });
  sortie.mock.restore();
});

test("les messages et formulaires respectent les limites de Discord", () => {
  for (const c of Object.keys(CATEGORIES) as Categorie[]) assert.doesNotThrow(() => creerFormulaire(c).toJSON(), c);
  assert.equal(composerPanneau().components!.length, 1);
  const message = composerTicket(1, "technique", "42", "77", [{ nom: "x", valeur: "[apnn.fr](https://x.fr)" + "*".repeat(900) }]);
  const valeur = message.embeds![0]!.fields![0]!.value;
  assert.ok(valeur.length <= 1024 && !valeur.startsWith("[apnn.fr]("));
  assert.deepEqual(message.allowed_mentions, { users: ["42"], roles: ["77"] });
});

test("dateIdentifiant lit la date d'un identifiant Discord", () => {
  assert.equal(dateIdentifiant("175928847299117063"), 1462015105796);
});

test("choisir un sujet ouvre son formulaire et remet la liste à zéro", async () => {
  const { m, choisir, reponses } = preparer();
  for (const c of Object.keys(CATEGORIES)) await choisir(c);
  await choisir("inconnu");
  assert.deepEqual(reponses, Object.keys(CATEGORIES).map((c) => `ticket:envoyer:${c}`));
  assert.equal(m.actualises.length, 4);
  const sortie = mock.method(console, "error", () => {});
  m.panneauEnPanne = true;
  await assert.doesNotReject(choisir("technique"));
  sortie.mock.restore();
});

test("le ticket reprend les réponses remplies et le guide de l'appareil", async () => {
  const { m, soumettre } = preparer();
  await soumettre("configuration", { appareil: "Windows 11", description: "Étape 2" });
  const [message] = m.messages as { embeds: { fields: { name: string; value: string }[] }[] }[];
  assert.deepEqual(message!.embeds[0]!.fields.map((f) => [f.name, f.value]), [
    ["Appareil ou logiciel", "Windows 11"], ["Où êtes-vous bloqué ?", "Étape 2"],
    ["Marche à suivre", "https://apnn.fr/configuration/#windows"],
  ]);
});

test("chaque formulaire a cinq champs au plus, aux identifiants uniques", () => {
  for (const c of Object.keys(CATEGORIES) as Categorie[]) {
    const ids = creerFormulaire(c).toJSON().components.map((l) => (l as unknown as { component: { custom_id: string } }).component.custom_id);
    assert.ok(ids.length <= 5 && new Set(ids).size === ids.length, c);
  }
});
