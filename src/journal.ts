// Ne jamais écrire le message ou le contenu : ils peuvent contenir le domaine demandé par un membre
export function journaliserErreur(contexte: string, erreur: unknown): void {
  const nom = erreur instanceof Error ? erreur.name.replace(/\[.*$/, "").trim() : "Erreur inconnue";
  const code = (erreur as { code?: unknown } | null)?.code;
  const suffixe = typeof code === "string" || typeof code === "number" ? ` (${code})` : "";
  console.error(`${contexte} : ${nom}${suffixe}`);
}
