function lire(nom: string): string | undefined {
  return process.env[nom]?.trim() || undefined;
}

function quitter(message: string): never {
  console.error(`${message} Voir le README.`);
  process.exit(1);
}

export function obligatoire(nom: string): string {
  return lire(nom) ?? quitter(`Variable d'environnement manquante : ${nom}.`);
}

function identifiant(nom: string): string | undefined {
  const valeur = lire(nom);
  if (valeur && !/^\d{17,20}$/.test(valeur)) quitter(`${nom} n'est pas un identifiant Discord.`);
  return valeur;
}

export interface Destination { salon: string; role?: string }

export function lireDestination(usage: "ALERT" | "BLOG"): Destination | null {
  const salon = identifiant(`DISCORD_${usage}_CHANNEL_ID`);
  const role = identifiant(`DISCORD_${usage}_ROLE_ID`);
  if (!salon && role) quitter(`DISCORD_${usage}_ROLE_ID est défini sans DISCORD_${usage}_CHANNEL_ID.`);
  return salon ? { salon, role } : null;
}

export function lireBureau(destination: Destination | null): string | undefined {
  const bureau = identifiant("DISCORD_BUREAU_ROLE_ID");
  if (bureau && !destination) quitter("DISCORD_BUREAU_ROLE_ID est défini sans DISCORD_ALERT_CHANNEL_ID.");
  return bureau;
}
