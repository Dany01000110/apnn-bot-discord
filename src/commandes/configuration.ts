import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, SlashCommandBuilder } from "discord.js";
import { COULEURS, type Commande } from "./commande.ts";

const IPV4 = "109.65.0.62";
const IPV6 = "2a0c:b641:1a0::100";
const HOTE = "dns.apnn.fr";
const DOH = `https://${HOTE}/dns-query`;
const ADRESSE_IPV4 = { nom: "Adresse IPv4", valeur: IPV4 };
const ADRESSE_IPV6 = { nom: "Adresse IPv6, seulement si votre connexion en a une", valeur: IPV6 };
const ADRESSE_DOH = { nom: "Adresse DNS sur HTTPS", valeur: DOH };

interface Guide {
  nom: string;
  emoji: string;
  ancre: string;
  chiffre: boolean;
  chemin: string;
  etapes: string[];
  copier: { nom: string; valeur: string }[];
  notes?: string[];
}

export const GUIDES = {
  windows: {
    nom: "Windows 11", emoji: "🪟", ancre: "windows", chiffre: true,
    chemin: "Paramètres > Réseau et Internet > Ethernet, ou Wi-Fi > Propriétés du matériel",
    etapes: [
      "À côté de « Attribution du serveur DNS », cliquez sur « Modifier » et choisissez « Manuel ».",
      "Activez IPv4 et saisissez l'adresse IPv4 dans « DNS préféré ».",
      "Dans « DNS sur HTTPS », choisissez « Activé (modèle manuel) » et saisissez l'adresse DNS sur HTTPS.",
      "Laissez le retour au texte en clair désactivé et « Autre DNS » vide.",
      "Si votre connexion a de l'IPv6, faites de même avec l'adresse IPv6.",
      "Enregistrez.",
    ],
    copier: [ADRESSE_IPV4, ADRESSE_DOH, ADRESSE_IPV6],
    notes: [
      "Le Wi-Fi et l'Ethernet se règlent séparément.",
      "Windows 10 ne sait pas chiffrer le DNS : réglez plutôt le navigateur. Dans Chrome ou Edge, cherchez « DNS sécurisé » dans les paramètres.",
    ],
  },
  android: {
    nom: "Android 9 et plus", emoji: "🤖", ancre: "android-9-et-plus", chiffre: true,
    chemin: "Paramètres > Réseau et Internet > DNS privé",
    etapes: [
      "Choisissez « Nom d'hôte du fournisseur DNS privé ».",
      "Saisissez le nom d'hôte ci-dessous, puis enregistrez.",
    ],
    copier: [{ nom: "Nom d'hôte", valeur: HOTE }],
    notes: ["L'intitulé varie selon les constructeurs : cherchez « DNS privé » dans les paramètres."],
  },
  ios: {
    nom: "iPhone et iPad", emoji: "🍎", ancre: "ios-et-ipados", chiffre: false,
    chemin: "Réglages > Wi-Fi > ⓘ à côté de votre réseau > Configurer le DNS",
    etapes: [
      "Choisissez « Manuel ».",
      "Supprimez les serveurs présents.",
      "Touchez « Ajouter un serveur », saisissez l'adresse IPv4, puis enregistrez.",
      "Si votre connexion a de l'IPv6, ajoutez aussi l'adresse IPv6.",
    ],
    copier: [ADRESSE_IPV4, ADRESSE_IPV6],
    notes: [
      "Ce réglage ne vaut que pour ce réseau Wi-Fi, pas pour la 4G ou la 5G.",
      "Un profil de configuration sera proposé sur le site. Il n'est pas encore prêt.",
    ],
  },
  firefox: {
    nom: "Firefox", emoji: "🦊", ancre: "firefox", chiffre: true,
    chemin: "Paramètres > Vie privée et sécurité > DNS via HTTPS",
    etapes: [
      "Choisissez « Protection maximale ».",
      "Dans la liste des fournisseurs, choisissez « Personnalisé ».",
      "Saisissez l'adresse ci-dessous.",
    ],
    copier: [ADRESSE_DOH],
    notes: ["Seul Firefox passera par l'APNN, pas le reste de l'appareil."],
  },
  systemd: {
    nom: "Linux avec systemd-resolved", emoji: "🐧", ancre: "linux-avec-systemd-resolved", chiffre: true,
    chemin: "/etc/systemd/resolved.conf",
    etapes: [
      "Mettez le contenu ci-dessous dans ce fichier.",
      "Lancez `sudo systemctl restart systemd-resolved`.",
      "Vérifiez avec `resolvectl status`.",
    ],
    copier: [{
      nom: "Contenu du fichier",
      valeur: `[Resolve]\nDNS=${IPV4}#${HOTE} ${IPV6}#${HOTE}\nDomains=~.\nDNSOverTLS=yes\nDNSSEC=no`,
    }],
    notes: ["`DNSSEC=no` est voulu : l'APNN valide déjà les réponses."],
  },
  linux: {
    nom: "Linux sans systemd-resolved", emoji: "🐧", ancre: "linux-sans-systemd-resolved", chiffre: false,
    chemin: "/etc/resolv.conf",
    etapes: [
      "Remplacez les lignes `nameserver` par celles ci-dessous.",
      "Sans connexion IPv6, ne gardez que la première.",
    ],
    copier: [{ nom: "Contenu du fichier", valeur: `nameserver ${IPV4}\nnameserver ${IPV6}` }],
    notes: ["Si NetworkManager ou le client DHCP réécrit ce fichier, saisissez les adresses dans les réglages de la connexion."],
  },
  box: {
    nom: "Toute la maison, depuis la box", emoji: "🏠", ancre: "toute-la-maison-depuis-la-box", chiffre: false,
    chemin: "Interface d'administration de la box > DHCP",
    etapes: [
      "Remplacez le serveur DNS par l'adresse IPv4.",
      "Second serveur : laissez le champ vide, ou répétez la même adresse.",
      "Si la box distribue aussi des DNS en IPv6, remplacez-les par l'adresse IPv6.",
      "Reconnectez les appareils au réseau.",
    ],
    copier: [ADRESSE_IPV4, ADRESSE_IPV6],
    notes: [
      "Toutes les box ne le permettent pas : dans ce cas, configurez chaque appareil.",
      "Sur les appareils qui savent chiffrer, préférez leur propre réglage.",
    ],
  },
  pihole: {
    nom: "Pi-hole", emoji: "🥧", ancre: "pi-hole", chiffre: true,
    chemin: "Unbound sur la même machine, puis Settings > DNS dans Pi-hole",
    etapes: [
      "Installez Unbound : `sudo apt install unbound`.",
      "Créez `/etc/unbound/unbound.conf.d/apnn.conf` avec le contenu ci-dessous.",
      "Lancez `sudo systemctl restart unbound`.",
      "Dans Pi-hole, décochez les serveurs proposés et saisissez `127.0.0.1#5335` comme seul serveur dans « Custom DNS servers ».",
      "Laissez « Use DNSSEC » décoché, sinon nos blocages deviennent des erreurs, puis « Save & Apply ».",
    ],
    copier: [{
      nom: "apnn.conf",
      valeur: [
        "server:",
        "    port: 5335",
        '    module-config: "iterator"',
        "    tls-cert-bundle: /etc/ssl/certs/ca-certificates.crt",
        "forward-zone:",
        '    name: "."',
        "    forward-tls-upstream: yes",
        `    forward-addr: ${IPV4}@853#${HOTE}`,
        `    forward-addr: ${IPV6}@853#${HOTE}`,
      ].join("\n"),
    }],
    notes: [
      "Si Unbound sert déjà Pi-hole en récursif, retirez d'abord son ancien fichier de configuration.",
      `Sans Unbound, saisissez \`${IPV4}\` dans Pi-hole : les requêtes ne seront alors pas chiffrées.`,
    ],
  },
  adguard: {
    nom: "AdGuard Home", emoji: "🛡️", ancre: "adguard-home", chiffre: true,
    chemin: "Paramètres > DNS",
    etapes: [
      "Dans « Serveurs DNS upstream », remplacez les serveurs présents par l'adresse du serveur.",
      "Dans « Serveurs DNS d'amorçage », saisissez l'adresse IPv4, et l'adresse IPv6 si votre connexion en a une.",
      "Laissez « Serveurs DNS de repli » vide, puis enregistrez.",
    ],
    copier: [{ nom: "Adresse du serveur", valeur: `tls://${HOTE}` }, ADRESSE_IPV4, ADRESSE_IPV6],
  },
} satisfies Record<string, Guide>;

export function presenterGuide(guide: Guide) {
  const embed = new EmbedBuilder()
    .setTitle(`${guide.emoji} ${guide.nom}`)
    .setColor(guide.chiffre ? COULEURS.vert : COULEURS.orange)
    .setDescription([
      guide.chiffre ? "🔒 Vos requêtes DNS seront chiffrées." : "⚠️ Ce réglage utilise le DNS classique, non chiffré.",
      `📍 **${guide.chemin}**`,
      guide.etapes.map((etape, i) => `${i + 1}. ${etape}`).join("\n"),
    ].join("\n\n"))
    .addFields(guide.copier.map(({ nom, valeur }) => ({ name: `📋 ${nom}`, value: `\`\`\`\n${valeur}\n\`\`\`` })))
    .setFooter({ text: "Bêta : notez vos réglages actuels avant de les changer, pour pouvoir les remettre en cas de coupure." });
  if (guide.notes) embed.addFields({ name: "💡 À savoir", value: guide.notes.map((note) => `- ${note}`).join("\n") });

  const boutons = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Vérifier mes DNS").setURL("https://apnn.fr/dns-check/"),
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Guide sur le site").setURL(`https://apnn.fr/configuration/#${guide.ancre}`),
  );
  return { embeds: [embed], components: [boutons] };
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
    await interaction.reply({ ...presenterGuide(guide), flags: MessageFlags.Ephemeral });
  },
};
