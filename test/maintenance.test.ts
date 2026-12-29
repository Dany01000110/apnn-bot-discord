import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import type { ChatInputCommandInteraction } from "discord.js";
import { creerCommandes } from "../src/commandes/index.ts";
import { composerMaintenance } from "../src/commandes/maintenance.ts";
import { presenterEtat } from "../src/commandes/status.ts";
import { GestionMaintenance, type Annonce, type Maintenance } from "../src/maintenance.ts";
import { chargerMaintenance, enregistrerMaintenance } from "../src/memoire.ts";

function preparer() {
  const m = { t: 0, panneDiscord: false, annonces: [] as Annonce[], disque: null as Maintenance | null };
  const gestion = new GestionMaintenance(null, {
    publier: async (a) => { if (m.panneDiscord) throw new Error("Discord en panne"); m.annonces.push(a); },
    enregistrer: async (x) => { m.disque = x; },
    horloge: () => m.t,
  });
  return { m, gestion, types: () => m.annonces.map((a) => a.type) };
}

async function appeler(gestion: GestionMaintenance, bureau: boolean, sous: string, options: Record<string, unknown> = {}) {
  const reponses: string[] = [];
  const lire = (nom: string) => options[nom] ?? null;
  const interaction = {
    options: { getSubcommand: () => sous, getInteger: lire, getBoolean: lire, getString: lire },
    deferReply: async () => {}, editReply: async (r: string) => { reponses.push(r); },
  } as unknown as ChatInputCommandInteraction;
  await creerCommandes({ gestion, estDuBureau: async () => bureau }).get("maintenance")!.executer(interaction);
  return reponses.join();
}

test("la commande est refusée hors du bureau, et absente sans rôle configuré", async () => {
  const { m, gestion } = preparer();
  assert.match(await appeler(gestion, false, "debut", { duree: 30, coupure: true }), /réservée au bureau/);
  assert.match(await appeler(gestion, false, "fin"), /réservée au bureau/);
  assert.equal(gestion.active(), null);
  assert.deepEqual(m.annonces, []);
  assert.equal(creerCommandes({ gestion }).has("maintenance"), false);
});

test("le bureau commence, modifie et termine une maintenance", async () => {
  const { m, gestion, types } = preparer();
  assert.match(await appeler(gestion, true, "fin"), /Aucune maintenance/);
  assert.match(await appeler(gestion, true, "debut", { duree: 30, coupure: false, motif: " Disque " }), /panne totale sera toujours signalée/);
  assert.deepEqual(m.disque, { debut: 0, fin: 1800, coupure: false, motif: "Disque" });
  m.t = 600;
  await appeler(gestion, true, "debut", { duree: 60, coupure: true });
  assert.deepEqual(gestion.active(), { debut: 0, fin: 4200, coupure: true, motif: null });
  assert.match(await appeler(gestion, true, "fin"), /terminée/);
  assert.equal(gestion.active(), null);
  assert.equal(m.disque, null);
  assert.deepEqual(types(), ["debut", "modification", "fin"]);
});

test("une maintenance échue cesse aussitôt, et sa fin est annoncée une fois", async () => {
  const sortie = mock.method(console, "error", () => {});
  const { m, gestion, types } = preparer();
  await gestion.commencer(5, true, null);
  await gestion.verifierEcheance();
  m.t = 300;
  m.panneDiscord = true;
  assert.equal(gestion.active(), null);
  await gestion.verifierEcheance();
  assert.notEqual(m.disque, null);
  m.panneDiscord = false;
  await gestion.verifierEcheance();
  await gestion.verifierEcheance();
  assert.deepEqual(types(), ["debut", "fin"]);
  assert.equal(m.disque, null);
  sortie.mock.restore();
});

test("si l'annonce échoue, la maintenance commence et le bureau est prévenu", async () => {
  const sortie = mock.method(console, "error", () => {});
  const { m, gestion } = preparer();
  m.panneDiscord = true;
  assert.match(await appeler(gestion, true, "debut", { duree: 30, coupure: true }), /n'a pas pu être publiée/);
  assert.notEqual(gestion.active(), null);
  sortie.mock.restore();
});

test("la maintenance survit à un redémarrage", async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), "apnn-"));
  t.after(() => rm(dossier, { recursive: true }));
  const fichier = join(dossier, "maintenance.json");
  const maintenance = { debut: 0, fin: 60, coupure: true, motif: "Disque" };
  assert.equal(await chargerMaintenance(fichier), null);
  await enregistrerMaintenance(fichier, maintenance);
  assert.deepEqual(await chargerMaintenance(fichier), maintenance);
  await enregistrerMaintenance(fichier, null);
  assert.equal(await chargerMaintenance(fichier), null);
  const sortie = mock.method(console, "error", () => {});
  await writeFile(fichier, '{"debut":0}');
  assert.equal(await chargerMaintenance(fichier), null);
  assert.equal(sortie.mock.callCount(), 1);
  sortie.mock.restore();
});

test("l'annonce ne notifie personne, et /status affiche la maintenance", () => {
  const maintenance = { debut: 0, fin: 60, coupure: true, motif: "@everyone" };
  assert.deepEqual(composerMaintenance({ type: "debut", maintenance }).allowed_mentions, { parse: [] });
  const champs = presenterEtat({ bilan: "inconnu", mesure: null, tempsDoh: 5 }, maintenance).toJSON().fields!;
  assert.match(champs[0]!.name, /Maintenance/);
});
