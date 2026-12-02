# Compta-Transfert

Application web progressive (PWA) **hors ligne d'abord** pour suivre, au quotidien, les transferts d'argent **Western Union**, **RIA** et **MoneyGram** réalisés dans une épicerie : balance due à chaque opérateur, récapitulatif et clôture de la journée, dépôts en banque, rapprochement, alertes, import des relevés CSV, export CSV/PDF.

**Application en ligne : https://s2spii.github.io/Compta-transfert/** (installable sur PC et mobile ; voir [`docs/DEPLOIEMENT.md`](docs/DEPLOIEMENT.md)).

C'est un outil de **contrôle et de rapprochement** : il ne remplace pas les systèmes des opérateurs. Toutes les données restent **sur l'appareil** (IndexedDB) ; aucune donnée n'est envoyée à un service externe.

- Décisions de conception : [`DECISIONS.md`](DECISIONS.md)
- Plan et découpage : [`PLAN.md`](PLAN.md)
- Architecture et référence de l'API interne : [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- Import CSV et ajout d'un nouveau format : [`docs/IMPORT_CSV.md`](docs/IMPORT_CSV.md) · échantillons : [`docs/samples/`](docs/samples/)
- Sécurité et confidentialité : [`docs/SECURITE.md`](docs/SECURITE.md) · hébergement et installation : [`docs/DEPLOIEMENT.md`](docs/DEPLOIEMENT.md)
- Mesures de performance : [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md)

## Utilisation au quotidien

1. **Chaque opération** : bouton « + Saisie » (ou touche `N` sur PC) → opérateur, envoi ou réception, montant → « Enregistrer ». Le reste (frais, MTCN, client…) est facultatif.
2. **Chaque dépôt en banque** : Dépôts → « Nouveau dépôt » (montant, opérateur ou répartition, photo du bordereau si besoin).
3. **En fin de journée** : Journée → saisir la balance relevée chez chaque opérateur (« constatée ») → vérifier les écarts → « Clôturer la journée ». Les montants de la journée sont alors figés.
4. **Relevés des opérateurs** : Imports → déposer le fichier CSV → vérifier → importer en brouillon → valider.
5. **Chaque semaine** : Paramètres → Sauvegarde → exporter une sauvegarde (de préférence chiffrée) sur un autre support. Les données ne vivent que sur cet appareil.

Les règles de calcul (frais inclus ou non dans la balance, dépôts déduits ou non) et les seuils d'alerte se règlent dans **Paramètres**.

## Démarrage

Prérequis : Node.js 22 ou plus récent, npm.

```bash
npm install
npm run dev        # http://localhost:5173
```

Pour essayer l'application avec des données réalistes, utilisez le chargement des données de démonstration (proposé sur une base vide).

## Scripts

| Commande | Rôle |
|---|---|
| `npm run dev` | Serveur de développement Vite |
| `npm run build` | Build de production (`dist/`, service worker compris) |
| `npm run preview` | Sert le build sur http://localhost:4173 |
| `npm test` | Tests unitaires et d'intégration (Vitest, une passe) |
| `npm run test:watch` | Tests en mode surveillance |
| `npm run test:couverture` | Tests avec rapport de couverture (domaine, données, export) |
| `npm run typecheck` | Vérification TypeScript stricte (`tsc --noEmit`) |
| `npm run lint` | ESLint (typescript-eslint typé, react-hooks, jsx-a11y, règles de couches) |
| `npm run e2e` | Tests de bout en bout Playwright (build + preview, Chromium PC 1280 px et mobile 390 px) |
| `npm run perf` | Mesures de performance sur 50 000 opérations (voir `docs/PERFORMANCE.md`) |
| `npm run verifier` | typecheck + lint + tests + build |

## Structure

```
src/
  domaine/      Cœur métier pur (TypeScript, sans React ni Dexie) : types, schémas Zod,
                montants, dates, balances, journée, alertes, doublons.
  donnees/      Persistance IndexedDB (Dexie) : repositories, audit, outbox, hooks React.
  export/       Export CSV (format D-10) et PDF (jsPDF chargé à la demande).
  ui/           Composants accessibles réutilisables (boutons, champs, dialogues, tableaux…).
  coquille/     Mise en page : barre latérale (PC), barre basse (mobile), en-tête, raccourcis.
  pages/        Un dossier par écran (export par défaut), chargé à la demande.
  securite/     Verrouillage par code PIN (point d'extension `GardeVerrouillage`).
  pwa/          Service worker : enregistrement et invite de mise à jour.
  routes.tsx    Déclaration unique des routes.
  chemins.ts    Constructeurs de chemins (`chemins.operation(id)`…).
e2e/            Tests Playwright.
docs/           Documentation technique.
public/         Icônes et fichiers statiques.
pwa.config.ts   Configuration vite-plugin-pwa (manifest, Workbox).
```

## Principes

- **Montants en centimes entiers** partout (aucun flottant dans les calculs).
- **Toute écriture est tracée** : une transaction écrit l'enregistrement, une entrée d'audit (append-only) et une entrée d'outbox (préparation de la synchronisation).
- **Journée clôturée = lecture seule, montants figés** ; réouverture justifiée et tracée ; toute écriture antérieure à une clôture est confirmée et signalée.
- Interface **100 % en français**, accessible (cibles ≥ 44 px, focus visible, `aria-live`, mode sombre, mouvements réduits), utilisable au clavier (`N` : nouvelle opération) et au pavé numérique sur mobile.
- **Sécurité** : CSP stricte, aucune ressource externe (polices auto-hébergées), seuls les 4 derniers caractères d'un compte bancaire sont conservés.
