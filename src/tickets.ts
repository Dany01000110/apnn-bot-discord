// Cycle de vie des tickets. Discord est derrière `SalonTickets`, pour tester sans réseau.
import type { RESTPostAPIChannelMessageJSONBody } from "discord.js";
import { journaliserErreur } from "./journal.ts";

const JOUR_MS = 24 * 3600_000;
/** Délai entre la fermeture et la suppression du fil */
export const CONSERVATION_JOURS = 30;
/** Un ticket sans message pendant ce délai est fermé, pour que tout finisse par être supprimé */
export const INACTIVITE_JOURS = 14;

export const CATEGORIES = {
  "faux-positif": "Faux positif",
  configuration: "Aide à la configuration",
  technique: "Problème technique",
  association: "Association et adhésion",
} as const;
export type Categorie = keyof typeof CATEGORIES;

// Pas d'identifiant de membre ici : c'est l'accès au fil privé qui dit qui peut agir sur un ticket
export interface Ticket {
  numero: number;
  fil: string;
  categorie: Categorie;
  /** Nom signalé, pour un faux positif */
  domaine: string | null;
  /** Dates en millisecondes Unix. `clos` vaut `null` tant que le ticket est ouvert. */
  ouvert: number;
  clos: number | null;
}
export interface Registre { prochain: number; tickets: Ticket[] }

export interface SalonTickets {
  creerFil(nom: string): Promise<string>;
  ajouterMembre(fil: string, membre: string): Promise<void>;
  poster(fil: string, message: RESTPostAPIChannelMessageJSONBody): Promise<void>;
  verrouiller(fil: string, verrouille: boolean): Promise<void>;
  /** Ne signale pas d'erreur si le fil n'existe plus */
  supprimer(fil: string): Promise<void>;
  /** Date du dernier message, ou `null` si le fil n'existe plus */
  derniereActivite(fil: string): Promise<number | null>;
}

export function numeroLisible(numero: number): string {
  return String(numero).padStart(4, "0");
}

export class GestionTickets {
  private registre: Registre;
  private readonly salon: SalonTickets;
  private readonly enregistrer: (registre: Registre) => Promise<void>;
  private readonly horloge: () => number;
  private file: Promise<unknown> = Promise.resolve();

  constructor(registre: Registre, salon: SalonTickets, enregistrer: (r: Registre) => Promise<void>, horloge = Date.now) {
    this.registre = registre;
    this.salon = salon;
    this.enregistrer = enregistrer;
    this.horloge = horloge;
  }

  trouver(fil: string | null): Ticket | null {
    return this.registre.tickets.find((t) => t.fil === fil) ?? null;
  }

  ouverts(): Ticket[] {
    return this.registre.tickets.filter((t) => t.clos === null);
  }

  ouvrir(
    categorie: Categorie, membre: string, domaine: string | null,
    composer: (numero: number) => RESTPostAPIChannelMessageJSONBody,
  ): Promise<Ticket> {
    return this.exclusif(async () => {
      const numero = this.registre.prochain;
      const fil = await this.salon.creerFil(`${numeroLisible(numero)} · ${CATEGORIES[categorie]}`);
      try {
        await this.salon.ajouterMembre(fil, membre);
        await this.salon.poster(fil, composer(numero));
      } catch (erreur) {
        await this.salon.supprimer(fil).catch((e: unknown) => journaliserErreur("Suppression d'un ticket incomplet", e));
        throw erreur;
      }
      const ticket: Ticket = { numero, fil, categorie, domaine, ouvert: this.horloge(), clos: null };
      await this.changer({ prochain: numero + 1, tickets: [...this.registre.tickets, ticket] });
      return ticket;
    });
  }

  /** Faux si le fil n'est pas un ticket ouvert */
  fermer(fil: string, message: string): Promise<boolean> {
    return this.exclusif(() => this.fermerSansAttendre(fil, message));
  }

  /** `null` si aucun ticket fermé ne porte ce numéro */
  rouvrir(numero: number): Promise<Ticket | null> {
    return this.exclusif(async () => {
      const ticket = this.registre.tickets.find((t) => t.numero === numero && t.clos !== null);
      if (!ticket) return null;
      await this.salon.verrouiller(ticket.fil, false);
      await this.modifier(ticket, null);
      await this.salon.poster(ticket.fil, { content: "🔓 Ticket rouvert par l'équipe.", allowed_mentions: { parse: [] } });
      return ticket;
    });
  }

  ajouterMembre(fil: string, membre: string): Promise<void> {
    return this.salon.ajouterMembre(fil, membre);
  }

  poster(fil: string, content: string): Promise<void> {
    return this.salon.poster(fil, { content, allowed_mentions: { parse: [] } });
  }

  /** Supprime les tickets fermés arrivés à échéance et ferme les tickets inactifs. À appeler régulièrement. */
  entretenir(): Promise<void> {
    return this.exclusif(async () => {
      for (const ticket of this.registre.tickets) {
        try {
          if (ticket.clos !== null) {
            if (this.horloge() - ticket.clos < CONSERVATION_JOURS * JOUR_MS) continue;
            await this.salon.supprimer(ticket.fil);
            await this.oublier(ticket);
            continue;
          }
          const activite = await this.salon.derniereActivite(ticket.fil);
          if (activite === null) await this.oublier(ticket);
          else if (this.horloge() - activite >= INACTIVITE_JOURS * JOUR_MS) {
            await this.fermerSansAttendre(ticket.fil, `🔒 Ticket fermé après ${INACTIVITE_JOURS} jours sans message.`);
          }
        } catch (erreur) {
          journaliserErreur(`Entretien du ticket ${numeroLisible(ticket.numero)}`, erreur);
        }
      }
    });
  }

  private async fermerSansAttendre(fil: string, message: string): Promise<boolean> {
    const ticket = this.trouver(fil);
    if (!ticket || ticket.clos !== null) return false;
    const suppression = Math.floor((this.horloge() + CONSERVATION_JOURS * JOUR_MS) / 1000);
    await this.poster(fil, `${message}\nCe fil sera supprimé le <t:${suppression}:D>.`);
    await this.salon.verrouiller(fil, true);
    await this.modifier(ticket, this.horloge());
    return true;
  }

  private modifier(ticket: Ticket, clos: number | null): Promise<void> {
    return this.changer({
      ...this.registre, tickets: this.registre.tickets.map((t) => (t.numero === ticket.numero ? { ...t, clos } : t)),
    });
  }

  private oublier(ticket: Ticket): Promise<void> {
    return this.changer({ ...this.registre, tickets: this.registre.tickets.filter((t) => t.numero !== ticket.numero) });
  }

  private async changer(registre: Registre): Promise<void> {
    this.registre = registre;
    try {
      await this.enregistrer(registre);
    } catch (erreur) {
      journaliserErreur("Enregistrement des tickets", erreur);
    }
  }

  /** Une opération à la fois : ni numéro en double, ni double fermeture */
  private exclusif<T>(operation: () => Promise<T>): Promise<T> {
    const resultat = this.file.then(operation);
    this.file = resultat.catch(() => {});
    return resultat;
  }
}
