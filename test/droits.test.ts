import assert from "node:assert/strict";
import { test } from "node:test";
import { PermissionFlagsBits as D } from "discord.js";
import { problemesEquipe, type Contexte } from "../src/droits.ts";

const VUE = String(D.ViewChannel);
const regle = (id: string, allow: bigint, deny = 0n) => ({ id, allow: String(allow), deny: String(deny) });
const contexte = (regles: Contexte["regles"], mentionable = false): Contexte => ({
  serveur: "1", equipe: "2", bot: { id: "9", roles: ["3"] }, regles,
  roles: [{ id: "1", permissions: VUE, mentionable: false }, { id: "2", permissions: "0", mentionable }, { id: "3", permissions: "0", mentionable: false }],
});
const EQUIPE = regle("2", D.ManageThreads), BOT = regle("9", D.MentionEveryone);

test("problemesEquipe signale une mention sans effet et un accès manquant", () => {
  assert.equal(problemesEquipe(contexte([])).length, 2);
  assert.match(problemesEquipe(contexte([EQUIPE])).join(), /ni notifiée ni ajoutée/);
  assert.match(problemesEquipe(contexte([BOT])).join(), /Gérer les fils/);
  assert.deepEqual(problemesEquipe(contexte([EQUIPE, BOT])), []);
  assert.deepEqual(problemesEquipe(contexte([EQUIPE], true)), []);
  assert.match(problemesEquipe({ ...contexte([]), equipe: "404" }).join(), /n'existe pas/);
});

test("problemesEquipe applique les règles dans l'ordre de Discord", () => {
  const prive = regle("1", 0n, D.ViewChannel);
  assert.match(problemesEquipe(contexte([prive, EQUIPE, BOT])).join(), /ne voit pas/);
  assert.deepEqual(problemesEquipe(contexte([prive, regle("2", D.ManageThreads | D.ViewChannel), regle("3", 0n, D.MentionEveryone), BOT])), []);
});
