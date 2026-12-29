import { EmbedBuilder, SlashCommandBuilder } from "discord.js";
import { COULEURS, type Commande } from "./commande.ts";

// Résumé de content/configuration.md (dépôt site), à mettre à jour avec cette page
const IPV4 = "109.65.0.62";
const IPV6 = "2a0c:b641:1a0::100";
const HOTE = "dns.apnn.fr";
const DOH = `https://${HOTE}/dns-query`;
const NON_CHIFFRE = "⚠️ Ce réglage utilise le DNS classique, non chiffré.";

interface Guide { nom: string; ancre: string; texte: string[]; disponible?: false }

export const GUIDES = {
  windows: {
    nom: "Windows 11", ancre: "windows", texte: [
      "**Paramètres > Réseau et Internet**, puis « Ethernet », ou « Wi-Fi » et « Propriétés du matériel ». À côté de « Attribution du serveur DNS », cliquer sur « Modifier » et choisir « Manuel ».",
      `1. Activer IPv4 et saisir \`${IPV4}\` dans « DNS préféré ».`,
      `2. Dans « DNS sur HTTPS », choisir « Activé (modèle manuel) » et saisir \`${DOH}\`.`,
      "3. Laisser le retour au texte en clair désactivé et « Autre DNS » vide.",
      `4. Seulement avec une connexion IPv6, faire de même en IPv6 avec \`${IPV6}\`.`,
      "5. Enregistrer.",
      "Le Wi-Fi et l'Ethernet se règlent séparément. Windows 10 ne sait pas chiffrer le DNS : régler plutôt le navigateur.",
    ],
  },
  android: {
    nom: "Android 9 et plus", ancre: "android-9-et-plus", texte: [
      "**Paramètres > Réseau et Internet > DNS privé**. L'intitulé varie selon les constructeurs.",
      `Choisir « Nom d'hôte du fournisseur DNS privé » et saisir \`${HOTE}\`.`,
    ],
  },
  ios: {
    nom: "iPhone et iPad", ancre: "ios-et-ipados", disponible: false,
    texte: ["Un profil de configuration sera proposé sur le site. Il n'est pas encore prêt."],
  },
  firefox: {
    nom: "Firefox", ancre: "firefox", texte: [
      "**Paramètres > Vie privée et sécurité > DNS via HTTPS**.",
      `Choisir « Protection maximale », puis le fournisseur « Personnalisé », et saisir \`${DOH}\`.`,
    ],
  },
  systemd: {
    nom: "Linux avec systemd-resolved", ancre: "linux-avec-systemd-resolved", texte: [
      "Dans `/etc/systemd/resolved.conf` :",
      `\`\`\`ini\n[Resolve]\nDNS=${IPV4}#${HOTE} ${IPV6}#${HOTE}\nDomains=~.\nDNSOverTLS=yes\nDNSSEC=no\n\`\`\``,
      "Puis `sudo systemctl restart systemd-resolved`, et vérifier avec `resolvectl status`.",
      "`DNSSEC=no` est voulu : l'APNN valide déjà les réponses.",
    ],
  },
  linux: {
    nom: "Linux sans systemd-resolved", ancre: "linux-sans-systemd-resolved", texte: [
      "Dans `/etc/resolv.conf`, remplacer les lignes `nameserver` par :",
      `\`\`\`\nnameserver ${IPV4}\nnameserver ${IPV6}\n\`\`\``,
      "Sans connexion IPv6, ne garder que la première. Si NetworkManager ou le client DHCP réécrit ce fichier, saisir les adresses dans les réglages de la connexion.",
      NON_CHIFFRE,
    ],
  },
  box: {
    nom: "Toute la maison, depuis la box", ancre: "toute-la-maison-depuis-la-box", texte: [
      `Dans les réglages **DHCP** de la box, remplacer les serveurs DNS par \`${IPV4}\`. Second serveur : laisser vide ou répéter la même adresse.`,
      `Si la box distribue aussi des DNS en IPv6, les remplacer par \`${IPV6}\`. Reconnecter ensuite les appareils.`,
      "Toutes les box ne le permettent pas : dans ce cas, configurer chaque appareil.",
      NON_CHIFFRE,
    ],
  },
  pihole: {
    nom: "Pi-hole", ancre: "pi-hole", texte: [
      "Pour chiffrer, installer Unbound sur la même machine comme relais DoT : le fichier à créer est sur le site.",
      "Dans **Settings > DNS**, décocher les serveurs proposés et saisir `127.0.0.1#5335` comme seul serveur.",
      "Laisser « Use DNSSEC » décoché, sinon nos blocages deviennent des erreurs.",
      `Sans Unbound, saisir \`${IPV4}\`, et \`${IPV6}\` avec une connexion IPv6. C'est alors du DNS classique, non chiffré.`,
    ],
  },
  adguard: {
    nom: "AdGuard Home", ancre: "adguard-home", texte: [
      `**Paramètres > DNS**. Dans « Serveurs DNS upstream », remplacer les serveurs présents par \`tls://${HOTE}\` ou \`${DOH}\`.`,
      `Dans « Serveurs DNS d'amorçage », saisir \`${IPV4}\`, et \`${IPV6}\` avec une connexion IPv6.`,
      "Laisser « Serveurs DNS de repli » vide.",
    ],
  },
} satisfies Record<string, Guide>;

export function presenterGuide(guide: Guide): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(`Configurer ${guide.nom}`)
    .setURL(`https://apnn.fr/configuration/#${guide.ancre}`)
    .setColor(guide.disponible === false ? COULEURS.gris : COULEURS.vert)
    .setDescription(guide.texte.join("\n"));
  if (guide.disponible === false) return embed;
  return embed
    .addFields({ name: "Ensuite", value: "[Vérifier que vos requêtes passent par l'APNN](https://apnn.fr/dns-check/)" })
    .setFooter({ text: "Bêta : notez vos réglages actuels avant de les changer, pour pouvoir les remettre en cas de coupure." });
}

export const configuration: Commande = {
  definition: new SlashCommandBuilder()
    .setName("config")
    .setDescription("Utiliser les DNS de l'APNN sur votre appareil")
    .addStringOption((o) => o.setName("appareil").setDescription("Appareil ou logiciel à configurer").setRequired(true)
      .addChoices(Object.entries(GUIDES).map(([value, { nom }]) => ({ name: nom, value }))))
    .toJSON(),
  async executer(interaction) {
    const guide = GUIDES[interaction.options.getString("appareil", true) as keyof typeof GUIDES];
    await interaction.reply({ embeds: [presenterGuide(guide)] });
  },
};
