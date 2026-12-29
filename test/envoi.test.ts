import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { REST } from "discord.js";
import { composer, envoyer } from "../src/alertes.ts";

test("envoyer publie l'alerte dans le salon, et signale un refus de Discord", async (t) => {
  const recus: { url?: string; corps: any }[] = [];
  let statut = 200;
  const serveur = createServer(async (req, res) => {
    let corps = "";
    for await (const morceau of req) corps += morceau;
    recus.push({ url: req.url, corps: JSON.parse(corps) });
    res.writeHead(statut, { "content-type": "application/json" });
    res.end(statut === 200 ? "{}" : JSON.stringify({ code: 50013, message: "Missing Permissions" }));
  }).listen(0, "127.0.0.1");
  await once(serveur, "listening");
  t.after(() => { serveur.closeAllConnections(); serveur.close(); });

  const rest = new REST({ api: `http://127.0.0.1:${(serveur.address() as AddressInfo).port}` }).setToken("faux");
  const etat = { bilan: "inconnu", mesure: null, tempsDoh: null } as const;
  const corps = composer({ type: "incident", situation: { gravite: "panne", hors: [] }, debut: 0 }, etat, "42");
  await envoyer(rest, { salon: "123" }, corps);
  assert.match(recus[0]!.url!, /\/channels\/123\/messages$/);
  assert.equal(recus[0]!.corps.content, "<@&42>");
  assert.match(recus[0]!.corps.embeds[0].title, /Panne/);

  statut = 403;
  await assert.rejects(envoyer(rest, { salon: "123" }, corps), { code: 50013 });
});
