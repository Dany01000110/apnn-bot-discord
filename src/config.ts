function lire(nom: string): string | undefined {
  return process.env[nom]?.trim() || undefined;
}

function quitter(message: string): never {
  console.error(`${message} Voir .env.example.`);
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

/** `null` si aucun salon n'est configuré : les alertes sont alors désactivées */
export function lireDestination(): Destination | null {
  const salon = identifiant("DISCORD_ALERT_CHANNEL_ID");
  const role = identifiant("DISCORD_ALERT_ROLE_ID");
  if (!salon && role) quitter("DISCORD_ALERT_ROLE_ID est défini sans DISCORD_ALERT_CHANNEL_ID.");
  return salon ? { salon, role } : null;
}

/** Rôle autorisé à utiliser `/maintenance`. Sans lui, la commande n'est pas installée. */
export function lireBureau(destination: Destination | null): string | undefined {
  const bureau = identifiant("DISCORD_BUREAU_ROLE_ID");
  if (bureau && !destination) quitter("DISCORD_BUREAU_ROLE_ID est défini sans DISCORD_ALERT_CHANNEL_ID.");
  return bureau;
}
