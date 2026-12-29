// Message d'état permanent du salon des alertes : un seul message, modifié sur place, donc sans notification.
import type { RESTPostAPIChannelMessageJSONBody } from "discord.js";
import { presenterEtat } from "./commandes/status.ts";
import type { Etat } from "./etat.ts";
import { situer } from "./incidents.ts";
import { journaliserErreur } from "./journal.ts";
import type { Maintenance } from "./maintenance.ts";

/** Sans changement d'état, le message n'est modifié qu'à cet intervalle */
const RAFRAICHISSEMENT_MS = 5 * 60_000;

export interface Emplacement { salon: string; message: string }

export interface MoyensStatut {
  publier(message: RESTPostAPIChannelMessageJSONBody): Promise<string>;
  /** Faux si le message n'existe plus */
  modifier(id: string, message: RESTPostAPIChannelMessageJSONBody): Promise<boolean>;
  enregistrer(emplacement: Emplacement): Promise<void>;
}

export function composerStatut(etat: Etat, maintenance: Maintenance | null): RESTPostAPIChannelMessageJSONBody {
  const embed = presenterEtat(etat, maintenance).setAuthor({ name: "État actuel, mis à jour automatiquement" });
  return { embeds: [embed.toJSON()], allowed_mentions: { parse: [] } };
}

export class MessageStatut {
  private message: string | null;
  private readonly salon: string;
  private readonly moyens: MoyensStatut;
  private affiche = { cle: "", date: 0 };

  constructor(emplacement: Emplacement | null, salon: string, moyens: MoyensStatut) {
    // Un message laissé dans un ancien salon n'est pas repris
    this.message = emplacement?.salon === salon ? emplacement.message : null;
    this.salon = salon;
    this.moyens = moyens;
  }

  async actualiser(etat: Etat, maintenance: Maintenance | null, maintenant = Date.now()): Promise<void> {
    const cle = JSON.stringify([situer(etat), maintenance]);
    if (cle === this.affiche.cle && maintenant - this.affiche.date < RAFRAICHISSEMENT_MS) return;
    const contenu = composerStatut(etat, maintenance);
    try {
      if (!this.message || !await this.moyens.modifier(this.message, contenu)) {
        this.message = await this.moyens.publier(contenu);
        await this.moyens.enregistrer({ salon: this.salon, message: this.message });
      }
      this.affiche = { cle, date: maintenant };
    } catch (erreur) {
      journaliserErreur("Message d'état", erreur);
    }
  }
}
