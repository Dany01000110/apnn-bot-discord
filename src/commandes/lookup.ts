import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from "discord.js";
import { interroger, lireNom, nomCode, verdict, type Resultat, type TypeDns, type Verdict } from "../dns.ts";
import { COULEURS, type Commande } from "./commande.ts";

const TYPES_PROPOSES: TypeDns[] = [
  "A", "AAAA", "CNAME", "MX", "NS", "TXT", "SOA", "CAA", "SRV", "HTTPS", "PTR", "DS", "DNSKEY",
];
const CONFIDENTIALITE = "Discord voit le nom saisi. Pour l'éviter : apnn.fr/lookup";
const LONGUEUR_MAX = 3500;

const VERDICTS: Record<Verdict, { titre: string; couleur: number }> = {
  trouve: { titre: "🟢 Réponse trouvée", couleur: COULEURS.vert },
  vide: { titre: "⚪ Pas d'enregistrement de ce type", couleur: COULEURS.gris },
  bloque: { titre: "🛡️ Nom bloqué par nos listes", couleur: COULEURS.orange },
  inexistant: { titre: "⚪ Ce nom n'existe pas", couleur: COULEURS.gris },
  refus: { titre: "🟠 Trop de questions, réessayez dans une minute", couleur: COULEURS.orange },
  bogus: { titre: "🔴 Signature DNSSEC invalide, réponse refusée", couleur: COULEURS.rouge },
  echec: { titre: "🔴 Le résolveur n'a pas trouvé de réponse", couleur: COULEURS.rouge },
};

/** Le contenu d'un enregistrement est choisi par des tiers : il ne doit pas sortir du bloc de code */
function neutraliser(texte: string): string {
  return texte.replace(/`/g, "ˋ").replace(/[\x00-\x1f\x7f]/g, " ");
}

function blocReponses(r: Resultat): string {
  const lignes: string[] = [];
  let longueur = 0;
  for (const e of r.reponses) {
    let ligne = neutraliser(`${e.nom} ${e.ttl} ${e.type} ${e.valeur}`);
    if (ligne.length > 1000) ligne = ligne.slice(0, 1000) + "…";
    if (longueur + ligne.length > LONGUEUR_MAX) break;
    longueur += ligne.length + 1;
    lignes.push(ligne);
  }
  const reste = r.reponses.length - lignes.length;
  return "```\n" + lignes.join("\n") + "\n```" + (reste ? `\n${reste} autre(s) non affiché(s).` : "");
}

export function presenterLookup(nom: string, type: TypeDns, r: Resultat, tickets = false): EmbedBuilder {
  const v = verdict(r);
  const parties = [`\`${nom}\` · ${type}`];
  if (r.reponses.length) parties.push(blocReponses(r));
  if (v === "bloque") {
    parties.push("[Voir ce que nous filtrons et signaler une erreur](https://apnn.fr/filtrage/)");
    if (tickets) parties.push("Bloqué à tort ? Ouvrez un ticket « Faux positif » avec `/ticket ouvrir`.");
  } else {
    for (const e of r.ede.slice(0, 3)) parties.push(`EDE ${e.code} ${neutraliser(e.texte).slice(0, 200)}`.trim());
  }

  const infos = [{ name: "Code", value: nomCode(r.code), inline: true }];
  if (v !== "bloque" && (r.code === 0 || r.code === 3)) {
    infos.push({ name: "DNSSEC", value: r.valide ? "vérifié" : "non signé", inline: true });
  }
  infos.push({ name: "Temps", value: `${r.temps} ms`, inline: true });
  if (r.frontal) infos.push({ name: "Frontal", value: neutraliser(r.frontal).slice(0, 100), inline: true });
  if (r.resolveur) infos.push({ name: "Résolveur", value: neutraliser(r.resolveur).slice(0, 100), inline: true });

  return new EmbedBuilder()
    .setTitle(VERDICTS[v].titre)
    .setColor(VERDICTS[v].couleur)
    .setDescription(parties.join("\n"))
    .addFields(infos)
    .setFooter({ text: CONFIDENTIALITE });
}

export const creerLookup = (tickets: boolean): Commande => ({
  definition: new SlashCommandBuilder()
    .setName("lookup")
    .setDescription("Interroger le DNS de l'APNN (Discord voit le nom saisi)")
    .addStringOption((o) => o.setName("nom").setDescription("Nom de domaine ou adresse IP").setRequired(true).setMaxLength(500))
    .addStringOption((o) => o.setName("type").setDescription("Type d'enregistrement (A par défaut)")
      .addChoices(TYPES_PROPOSES.map((t) => ({ name: t, value: t }))))
    .toJSON(),
  async executer(interaction) {
    const lu = lireNom(interaction.options.getString("nom", true));
    if (!lu) {
      await interaction.reply({
        content: "Ce n'est ni un nom de domaine ni une adresse IP.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const type = lu.inverse ? "PTR" : (interaction.options.getString("type") ?? "A") as TypeDns;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    let resultat: Resultat;
    try {
      resultat = await interroger(lu.nom, type);
    } catch {
      await interaction.editReply("Le bot n'a pas obtenu de réponse de dns.apnn.fr. Voir l'état du service avec `/status`.");
      return;
    }
    await interaction.editReply({ embeds: [presenterLookup(lu.nom, type, resultat, tickets)] });
  },
});
