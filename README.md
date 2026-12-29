# APNN : bot Discord

Bot du serveur Discord de l'[APNN](https://apnn.fr) : état du résolveur `dns.apnn.fr`, diagnostic DNS, alertes de panne, maintenances, annonces du blog et tickets.

TypeScript exécuté directement par Node, sans étape de compilation. discord.js est la seule dépendance en production.

## Commandes

| Commande | Rôle | Réponse |
|---|---|---|
| `/status` | État des serveurs et test DoH depuis le bot | Publique |
| `/lookup nom [type]` | Interroge `dns.apnn.fr` : résolu, bloqué, inexistant ou en erreur | Privée |
| `/config appareil` | Marche à suivre pour utiliser les DNS de l'APNN | Publique |
| `/maintenance debut duree coupure [motif]` | Suspend les alertes, ou modifie la maintenance en cours (bureau) | Privée, annonce dans le salon des alertes |
| `/maintenance fin` | Termine la maintenance (bureau) | Privée, annonce dans le salon des alertes |
| `/ticket ouvrir sujet` | Ouvre un formulaire, puis un fil privé avec l'équipe | Privée |
| `/ticket fermer [motif]` | Ferme le ticket du fil (membre du ticket ou équipe) | Privée |
| `/ticket ajouter membre` | Ajoute un membre au ticket du fil (équipe) | Privée |
| `/ticket rouvrir numero` | Rouvre un ticket fermé (équipe) | Privée |
| `/ticket liste` | Liste les tickets ouverts (équipe) | Privée |
| `/ticket panneau` | Publie la liste des sujets dans le salon des tickets (équipe) | Privée |

## Démarrer

Node 24 ou plus récent.

```
npm ci
cp .env.example .env
npm run dev
```

Le bot s'invite avec les scopes `bot` et `applications.commands`, sans intent privilégié. Les commandes sont installées sur le serveur à chaque démarrage.

| Script | Rôle |
|---|---|
| `npm run dev` | Lance le bot et le redémarre à chaque modification |
| `npm start` | Lance le bot |
| `npm test` | Tests, sans accès au réseau |
| `npm run typecheck` | Vérification des types |
| `npm run tester-alerte` | Envoie un message d'essai dans le salon des alertes, avec la mention du rôle |
| `npm run tester-blog` | Même essai dans le salon du blog |
| `npm run tester-ticket` | Vérifie les droits du bot et de l'équipe, avec un fil d'essai supprimé aussitôt |

## Configuration

| Variable | Rôle |
|---|---|
| `DISCORD_TOKEN` | Jeton du bot |
| `DISCORD_GUILD_ID` | Serveur où les commandes sont installées |
| `DISCORD_ALERT_CHANNEL_ID` | Salon des alertes. Vide : alertes désactivées |
| `DISCORD_ALERT_ROLE_ID` | Rôle mentionné quand le résolveur ne répond plus |
| `DISCORD_BLOG_CHANNEL_ID` | Salon des annonces du blog. Vide : annonces désactivées |
| `DISCORD_BLOG_ROLE_ID` | Rôle mentionné à chaque article |
| `DISCORD_TICKET_CHANNEL_ID` | Salon des tickets. Vide : `/ticket` non installée |
| `DISCORD_TICKET_ROLE_ID` | Rôle de l'équipe, mentionné à chaque ticket. Obligatoire avec le salon |
| `DISCORD_BUREAU_ROLE_ID` | Rôle autorisé à utiliser `/maintenance`. Vide : commande non installée |

Dans les salons des alertes et du blog, le bot a besoin de « Voir le salon », « Envoyer des messages » et « Intégrer des liens ». Les rôles mentionnés doivent être mentionnables.

## Déployer

```
docker compose up -d --build
```

À héberger hors des serveurs DNS de l'APNN, sans `dns.apnn.fr` comme résolveur : le bot tomberait en même temps que ce qu'il surveille.

L'incident annoncé, la maintenance en cours, les articles déjà annoncés et la liste des tickets sont gardés dans le volume `donnees`.

## Alertes

Un relevé par minute, à partir de `apnn.fr/etat/serveurs.json` et d'une requête DoH réelle. Un incident ou un rétablissement est annoncé après 3 relevés consécutifs.

Le salon contient aussi un message d'état permanent, modifié à chaque changement et au moins toutes les 5 minutes. S'il a été supprimé, il est publié de nouveau.

| Alerte | Condition | Mention | Suspendue en maintenance |
|---|---|---|---|
| Panne | Tous les frontaux ou tous les résolveurs arrêtés, ou ni mesures ni DNS | Oui | Si coupure prévue |
| DNS injoignable | Serveurs en marche, mais requête DoH en échec | Oui | Si coupure prévue |
| Service dégradé | Une partie des serveurs arrêtée | Non | Oui |
| Mesures indisponibles | Pas de mesures récentes, mais le DNS répond | Non | Oui |
| Service rétabli | Tout répond de nouveau | Non | Non |

Une maintenance dure 24 heures au plus et se termine seule à l'échéance.

## Blog

`apnn.fr/blog/rss.xml` est lu toutes les 10 minutes. Au premier lancement, les articles déjà en ligne sont retenus sans être annoncés. Un article daté de plus de 7 jours n'est jamais annoncé.

## Tickets

Quatre sujets : faux positif, aide à la configuration, problème technique, association et adhésion. Le choix d'un sujet dans le panneau ouvre un formulaire adapté, puis un fil privé du salon des tickets. Sujets et champs sont décrits dans `SUJETS` (`src/commandes/ticket.ts`), cinq champs au plus par formulaire.

- **Faux positif** : le blocage est vérifié avant l'ouverture. Un nom qui n'est pas bloqué n'ouvre pas de ticket. Le bouton « Vérifier le blocage » permet de contrôler l'exception une fois déployée.
- **Fermeture** : par le membre, l'équipe, ou après 14 jours sans message. Le fil est verrouillé, puis supprimé 30 jours après.

Droits à régler dans le salon des tickets :

| Qui | Droits |
|---|---|
| Bot | Voir le salon, Envoyer des messages, Intégrer des liens, Créer des fils privés, Envoyer des messages dans les fils, Gérer les fils, Mentionner @everyone, @here et tous les rôles (inutile si le rôle de l'équipe est mentionnable) |
| Équipe | Voir le salon, Envoyer des messages dans les fils, Gérer les fils (donne accès à tous les tickets) |
| `@everyone` | Voir le salon, Envoyer des messages dans les fils. Refuser : Envoyer des messages, Créer des fils |

Sans mention effective, Discord n'ajoute pas l'équipe au fil et ne signale aucune erreur. Le bot le vérifie au démarrage.

## Organisation

```
src/
  index.ts          démarrage, interactions Discord
  config.ts         variables d'environnement
  dns.ts            client DoH et décodage, porté de lookup.js (dépôt site)
  etat.ts           état des serveurs, mêmes règles que status.js (dépôt site)
  incidents.ts      décide quand alerter, sans entrée ni sortie
  surveillance.ts   boucle de relevés
  statut.ts         message d'état permanent
  alertes.ts        mise en forme et envoi des alertes
  maintenance.ts    maintenance en cours
  blog.ts           lecture du flux RSS et annonces
  tickets.ts        cycle de vie des tickets
  salon-tickets.ts  fils privés, par l'API Discord
  droits.ts         contrôle des droits de l'équipe
  memoire.ts        lecture et écriture de donnees/
  commandes/        une commande par fichier, liste dans index.ts. Les textes de
                    configuration.ts suivent content/configuration.md (dépôt site)
test/
```

## Confidentialité

- Aucun intent : le bot ne reçoit ni les messages, ni la liste des membres.
- Les noms demandés dans `/lookup` ne sont jamais journalisés. Les erreurs passent par `journaliserErreur`, qui n'en garde que le nom et le code : ne pas utiliser `console.error(erreur)`.
- Aucun identifiant de membre n'est écrit sur disque. Pour un ticket, seuls son numéro, son fil, son sujet, ses dates et le nom de domaine signalé le sont, jusqu'à la suppression du fil.
- Le contenu des tickets reste sur Discord. Le bot ne lit pas les messages : l'inactivité est déduite de l'identifiant du dernier.
