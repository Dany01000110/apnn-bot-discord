// Envoie un message d'essai dans le salon des alertes, pour vérifier les droits du bot avant une vraie panne.
import { REST } from "discord.js";
import { envoyer } from "./alertes.ts";
import { lireDestination, obligatoire } from "./config.ts";
import { journaliserErreur } from "./journal.ts";

const rest = new REST().setToken(obligatoire("DISCORD_TOKEN"));
const destination = lireDestination();
if (!destination) {
  console.error("DISCORD_ALERT_CHANNEL_ID n'est pas défini : les alertes sont désactivées.");
  process.exit(1);
}
const { role } = destination;
try {
  await envoyer(rest, destination, {
    ...(role ? { content: `<@&${role}>` } : {}),
    embeds: [{ title: "🔧 Test des alertes", description: "Ceci est un essai : aucun incident en cours." }],
    allowed_mentions: role ? { roles: [role] } : { parse: [] },
  });
  console.log("Message d'essai envoyé.");
} catch (erreur) {
  journaliserErreur("Envoi du message d'essai (droits du bot dans ce salon ?)", erreur);
  process.exitCode = 1;
}
