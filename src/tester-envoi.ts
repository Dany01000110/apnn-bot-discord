// Envoie un message d'essai dans le salon des alertes ou du blog, pour vérifier les droits du bot.
import { REST } from "discord.js";
import { envoyer } from "./alertes.ts";
import { lireDestination, obligatoire } from "./config.ts";
import { journaliserErreur } from "./journal.ts";

const usage = process.argv[2] === "blog" ? "BLOG" : "ALERT";
const rest = new REST().setToken(obligatoire("DISCORD_TOKEN"));
const destination = lireDestination(usage);
if (!destination) {
  console.error(`DISCORD_${usage}_CHANNEL_ID n'est pas défini : ces messages sont désactivés.`);
  process.exit(1);
}
const { role } = destination;
try {
  await envoyer(rest, destination, {
    ...(role ? { content: `<@&${role}>` } : {}),
    embeds: [usage === "BLOG"
      ? { title: "🔧 Test des annonces du blog", description: "Ceci est un essai : aucun nouvel article." }
      : { title: "🔧 Test des alertes", description: "Ceci est un essai : aucun incident en cours." }],
    allowed_mentions: role ? { roles: [role] } : { parse: [] },
  });
  console.log("Message d'essai envoyé.");
} catch (erreur) {
  journaliserErreur("Envoi du message d'essai (droits du bot dans ce salon ?)", erreur);
  process.exitCode = 1;
}
