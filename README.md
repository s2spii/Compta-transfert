# Compta-Transfert

Application web progressive (PWA) **hors ligne d'abord** pour suivre, au quotidien, les transferts d'argent **Western Union**, **RIA** et **MoneyGram** réalisés dans une épicerie : balance due à chaque opérateur, récapitulatif et clôture de la journée, dépôts en banque, rapprochement, alertes, import des relevés CSV, export CSV/PDF.

C'est un outil de **contrôle et de rapprochement** : il ne remplace pas les systèmes des opérateurs. Sans synchronisation, toutes les données restent sur l'appareil ; avec la synchronisation, elles sont envoyées uniquement chiffrées (Netlify et Neon ne peuvent pas les lire). La synchronisation est **facultative** : sans compte, rien n'est envoyé nulle part et l'application fonctionne exactement comme avant (données dans IndexedDB, sur l'appareil).

- Décisions de conception : [`DECISIONS.md`](DECISIONS.md)
- Plan et découpage : [`PLAN.md`](PLAN.md)
- Architecture et référence de l'API interne : [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- Import CSV et ajout d'un nouveau format : [`docs/IMPORT_CSV.md`](docs/IMPORT_CSV.md) · échantillons : [`docs/samples/`](docs/samples/)
- Sécurité et confidentialité : [`docs/SECURITE.md`](docs/SECURITE.md) · hébergement et installation : [`docs/DEPLOIEMENT.md`](docs/DEPLOIEMENT.md)
- Mesures de performance : [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md)
- Synchronisation multi-appareils : [conception](docs/superpowers/specs/2026-12-02-synchro-neon-design.md) · [plan](docs/superpowers/plans/2026-12-02-synchro-neon.md) · décision D‑20 dans [`DECISIONS.md`](DECISIONS.md)

## Utilisation au quotidien

1. **Chaque opération** : bouton « + Saisie » (ou touche `N` sur PC) → opérateur, envoi ou réception, montant → « Enregistrer ». Le reste (frais, MTCN, client…) est facultatif.
2. **Chaque dépôt en banque** : Dépôts → « Nouveau dépôt » (montant, opérateur ou répartition, photo du bordereau si besoin).
3. **En fin de journée** : Journée → saisir la balance relevée chez chaque opérateur (« constatée ») → vérifier les écarts → « Clôturer la journée ». Les montants de la journée sont alors figés.
4. **Relevés des opérateurs** : Imports → déposer le fichier CSV → vérifier → importer en brouillon → valider.
5. **Chaque semaine** : Paramètres → Sauvegarde → exporter une sauvegarde (de préférence chiffrée) sur un autre support. Sans synchronisation, les données ne vivent que sur cet appareil ; avec elle, la copie en ligne ne remplace pas une sauvegarde (une restauration y est propagée, et le mot de passe oublié la rend illisible).
6. **Utiliser plusieurs appareils** (PC et téléphone, facultatif) : Paramètres → Synchronisation.
   - **Sur le PC** : « Créer le compte de synchronisation » (code d'inscription communiqué par la personne qui a déployé le site, mot de passe d'au moins 12 caractères). L'application affiche aussitôt un **code de secours une seule fois** : le **noter sur papier** avant de fermer la fenêtre. Les données du PC partent ensuite, chiffrées, en arrière-plan (la progression s'affiche dans la section). Retirer d'abord les données de démonstration, s'il y en a.
   - **Sur le téléphone** : ouvrir l'application, Paramètres → Synchronisation → « Connecter cet appareil » avec le même mot de passe. La réception des données s'affiche dans la section (« Réception des données… »). Si le téléphone contient déjà des données, l'application demande :
     - **Fusionner** : garder les données du téléphone **et** celles du compte (union ; la version la plus récente l'emporte pour un même enregistrement, une journée garde tous ses événements). Indisponible si le téléphone contient des données de démonstration ;
     - **Remplacer** : abandonner les données du téléphone au profit de celles du compte (un instantané « avant restauration » est conservé d'abord ; les justificatifs déjà présents ne sont jamais effacés).
   - Ensuite, tout se met à jour tout seul à l'ouverture de l'application, quelques secondes après chaque saisie et toutes les 5 minutes tant qu'elle est visible ; « Synchroniser maintenant » force un échange. Hors ligne, la saisie continue normalement et part au retour de la connexion. Il n'y a **pas** de synchronisation quand l'application est fermée.
   - **Mot de passe oublié** : Paramètres → Synchronisation → « Mot de passe oublié ». Avec **un appareil encore connecté** et le code de secours, on choisit un nouveau mot de passe sans rien perdre ; les autres appareils se reconnectent avec ce nouveau mot de passe. Sans aucun appareil connecté, le code de secours permet seulement de **remettre à zéro** la copie en ligne : il faut ensuite recréer le compte depuis un appareil qui a encore ses données. Sans mot de passe ni code de secours, la copie en ligne est irrécupérable (les données restent intactes sur les appareils).
   - Détail, sécurité et limites : [`docs/SECURITE.md`](docs/SECURITE.md) §7 ; mise en ligne : [`docs/DEPLOIEMENT.md`](docs/DEPLOIEMENT.md) §8.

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
| `npm run dev:api` | API de synchronisation locale (base en mémoire) sur http://localhost:8788, à lancer avec `npm run dev` (proxy `/api` de Vite) |
| `npm run serveur-local` | Application construite (`dist/`) + API locale sur un seul port (essais de synchronisation hors Netlify) |
| `npm run e2e:synchro` | Parcours de synchronisation : deux navigateurs (deux appareils) contre le serveur local |
| `npm run perf` | Mesures de performance sur 50 000 opérations (voir `docs/PERFORMANCE.md`) |
| `npm run verifier:serveur` | Vérifie que la fonction Netlify (`netlify/functions/api.mts`) se compile en un seul fichier |
| `npm run verifier` | typecheck + lint + tests + vérification du bundle serveur + build |

## Structure

```
src/
  domaine/      Cœur métier pur (TypeScript, sans React ni Dexie) : types, schémas Zod,
                montants, dates, balances, journée, alertes, doublons.
  donnees/      Persistance IndexedDB (Dexie) : repositories, audit, outbox, hooks React ;
                `synchro/` : moteur de synchronisation chiffrée (client).
  export/       Export CSV (format D-10) et PDF (jsPDF chargé à la demande).
  ui/           Composants accessibles réutilisables (boutons, champs, dialogues, tableaux…).
  coquille/     Mise en page : barre latérale (PC), barre basse (mobile), en-tête, raccourcis.
  pages/        Un dossier par écran (export par défaut), chargé à la demande.
  securite/     Verrouillage par code PIN (point d'extension `GardeVerrouillage`) et primitives
                crypto de la synchronisation (clés du compte, paquets chiffrés).
  pwa/          Service worker : enregistrement et invite de mise à jour.
  routes.tsx    Déclaration unique des routes.
  chemins.ts    Constructeurs de chemins (`chemins.operation(id)`…).
serveur/        API de synchronisation (code partagé : fonctions Netlify et serveur local).
netlify/        Fonction Netlify unique `/api/*` ; `netlify.toml` à la racine.
scripts/        Serveur local (API sur base en mémoire) pour le développement et les E2E.
e2e/            Tests Playwright.
docs/           Documentation technique.
public/         Icônes et fichiers statiques.
pwa.config.ts   Configuration vite-plugin-pwa (manifest, Workbox).
```

## Principes

- **Montants en centimes entiers** partout (aucun flottant dans les calculs).
- **Toute écriture est tracée** : une transaction écrit l'enregistrement, une entrée d'audit (append-only) et une entrée d'outbox (file d'attente de la synchronisation, consommée par le moteur quand elle est activée).
- **Journée clôturée = lecture seule, montants figés** ; réouverture justifiée et tracée ; toute écriture antérieure à une clôture est confirmée et signalée.
- Interface **100 % en français**, accessible (cibles ≥ 44 px, focus visible, `aria-live`, mode sombre, mouvements réduits), utilisable au clavier (`N` : nouvelle opération) et au pavé numérique sur mobile.
- **Sécurité** : CSP stricte, aucune ressource externe (polices auto-hébergées ; l'API de synchronisation est sur la même origine), seuls les 4 derniers caractères d'un compte bancaire sont conservés, chiffrement de bout en bout de la synchronisation.
