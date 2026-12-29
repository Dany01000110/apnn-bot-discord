// Ouvre, verrouille puis supprime un fil privé d'essai, pour vérifier les droits du bot. Personne n'est mentionné.
import { REST } from "discord.js";
import { lireTickets, obligatoire } from "./config.ts";
import { verifierEquipe } from "./droits.ts";
import { journaliserErreur } from "./journal.ts";
import { creerSalonTickets } from "./salon-tickets.ts";

const rest = new REST().setToken(obligatoire("DISCORD_TOKEN"));
const serveur = obligatoire("DISCORD_GUILD_ID");
const reglages = lireTickets();
if (!reglages) {
  console.error("DISCORD_TICKET_CHANNEL_ID n'est pas défini : les tickets sont désactivés.");
  process.exit(1);
}
const salon = creerSalonTickets(rest, reglages.salon);
let etape = "Créer des fils privés";
let fil: string | undefined;
try {
  fil = await salon.creerFil("Essai du bot");
  etape = "Envoyer des messages dans les fils, Intégrer des liens";
  await salon.poster(fil, { embeds: [{ title: "🔧 Test des tickets" }] });
  etape = "Gérer les fils (verrouillage)";
  await salon.verrouiller(fil, true);
  etape = "Gérer les fils (suppression)";
  await salon.supprimer(fil);
  fil = undefined;
  etape = "Voir le salon";
  const problemes = await verifierEquipe(rest, serveur, reglages);
  for (const probleme of problemes) console.error(`À corriger : ${probleme}`);
  if (problemes.length) process.exitCode = 1;
  else console.log("Le bot et l'équipe ont tous les droits nécessaires. Le fil d'essai a été supprimé.");
} catch (erreur) {
  journaliserErreur(`Échec, droit à vérifier dans le salon des tickets : ${etape}`, erreur);
  if (fil) console.error("Le fil « Essai du bot » est peut-être encore présent : à supprimer à la main.");
  process.exitCode = 1;
}
