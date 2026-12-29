/** Une commande par membre et par délai : toutes les questions du bot partent d'une seule adresse IP, que nos frontaux limitent. */
export function creerLimite(delaiMs: number, horloge: () => number = Date.now) {
  const derniers = new Map<string, number>();
  return (membre: string): boolean => {
    const maintenant = horloge();
    for (const [id, date] of derniers) if (maintenant - date >= delaiMs) derniers.delete(id);
    if (derniers.has(membre)) return false;
    derniers.set(membre, maintenant);
    return true;
  };
}
