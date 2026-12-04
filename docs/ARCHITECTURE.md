# Architecture de Compta-Transfert

Document de référence pour tous les contributeurs (et les sous-agents du lot 2). Il décrit la structure, les règles de dépendance, les conventions, **l'API interne complète** et la façon de vérifier son travail. Le contrat fonctionnel reste [`DECISIONS.md`](../DECISIONS.md) : ce document dit *comment* il est implémenté.

> À lire en premier : §2 (règles de dépendance), §3 (conventions), §4 (qui possède quoi), puis la section de l'API qui vous concerne. Les exemples du §10 couvrent les cas courants.

---

## 1. Vue d'ensemble

```
src/
  domaine/        Cœur métier PUR (aucun import React/Dexie) — testé à ~99 %
    types.ts        Énumérations + interfaces de toutes les entités (D-04)
    schemas.ts      Schémas Zod (messages FR), vérifiés à la compilation contre types.ts
    montants.ts     parserMontant / formaterMontant / sommes en centimes
    dates.ts        Jours locaux YYYY-MM-DD, J-1/J-7/M-1, semaines (lundi), mois, formats fr
    operateurs.ts   Ordre, libellés, couleurs neutres, libellés de statuts, masquerCompte
    parametres.ts   Défauts D-06, fusion tolérante, devise gérée
    texte.ts        Normalisation pour la recherche, nettoyage de saisie, pluriels
    doublons.ts     Normalisation de référence, empreinte, détection fort/probable (D-08)
    alertes.ts      detecterAlertes() — 7 types (D-07)
    synchro.ts      Protocole partagé appareil/serveur : tables, limites, schémas Zod des requêtes (§13)
    fusionSynchro.ts  Règles de fusion : gagnant, journées, paramètres synchronisés (§13)
    calculs/
      balances.ts   variations, journalBalance, calculerBalances, index par jour, agrégation
      journee.ts    recapJournee, comparaisons J-1/S-1/M-1, dépôts vs attendus
  donnees/        Persistance Dexie (seule couche qui touche IndexedDB)
    db.ts           Schéma v1, instance `db`, TABLES, viderBase
    erreurs.ts      Erreurs typées + messageErreur()
    pagination.ts   Pagination, PageResultat
    commun.ts       (interne) contexte d'écriture, audit, outbox, validation
    operations.ts   Repository des opérations
    depots.ts       Repository des dépôts (+ justificatif dans la même transaction)
    piecesJointes.ts
    journees.ts     Constatées, clôture, réouverture, VERROU
    audit.ts        Journal append-only : lecture, export, événements libres
    parametres.ts   Lecture/écriture des paramètres
    importLots.ts   Lots d'import : brouillon → validation / annulation
    profilsImport.ts
    demo.ts         Données de démonstration
    cacheCalcul.ts  Historique complet (opérations, dépôts, journées, lots) lu une fois et partagé
    hooks.ts        Hooks React `useLiveQuery` prêts à l'emploi
    synchro/        Moteur de synchronisation chiffrée (client) : voir §13
  export/         CSV (D-10), PDF (jsPDF à la demande), colonnes standard, téléchargement
  ui/             Composants accessibles + hooks d'interface
  coquille/       Mise en page, navigation, écran d'erreur
  pages/          Un dossier par écran — export par défaut — chargé à la demande
  securite/       GardeVerrouillage (point d'extension PIN) ; clesSynchro.ts et paquetSynchro.ts (crypto de la synchro, §13)
  serveur/        API de synchronisation (hors bundle de l'application) : routeur, compte, synchro, base (§13)
  netlify/functions/api.mts   Fonction Netlify unique `/api/*` ; scripts/serveur-local.ts : même routeur sur PGlite
  pwa/            InvitationMiseAJour (service worker)
  routes.tsx      Déclaration UNIQUE des routes
  chemins.ts      Constructeurs de chemins
  main.tsx        Point d'entrée
  index.css       Jetons de design (Tailwind v4 `@theme`)
  test/           setup Vitest, fabriques de test, bouchons
```

Pile : Vite 8, React 19, TypeScript 6 (strict + `noUncheckedIndexedAccess`), Tailwind CSS 4, react-router 8 (routeur de données `createBrowserRouter`), Dexie 4 + dexie-react-hooks, Zod 4, date-fns 4, Recharts 3, PapaParse 5, jsPDF 4 + jspdf-autotable 5, JSZip 3, vite-plugin-pwa 2 (Workbox 7), Vitest 5 + Testing Library + fake-indexeddb, Playwright 1.63.0.

## 2. Règles de dépendance (vérifiées par ESLint)

```
pages ──► ui, donnees, domaine, export, chemins
coquille ─► ui, domaine, chemins
export ──► domaine, donnees/audit (uniquement)
ui ─────► domaine, donnees/erreurs (uniquement)
donnees ─► domaine        (jamais ui/pages)
domaine ─► rien           (ni React, ni Dexie, ni autre couche ; date-fns et zod autorisés)
serveur ─► domaine/synchro, domaine/fusionSynchro…, securite/pin (PAR CHEMINS RELATIFS)
```
- **Synchronisation** : primitives crypto dans `src/securite/`, moteur dans `src/donnees/synchro/`, serveur dans `serveur/`. Le serveur (et `netlify/`, `scripts/`) n'importe que `src/domaine/**` et `src/securite/pin.ts`, **par chemins relatifs, jamais `@/`** (le bundler Netlify ne lit pas les alias), sans React ni Dexie : ESLint le vérifie (`eslint.config.js`). Les modules partagés (`domaine/synchro.ts`, `securite/…`) n'importent à l'exécution que par chemins relatifs.

- `npm run lint` échoue si une règle est violée (`no-restricted-imports` dans `eslint.config.js`). Les fichiers de test sont exemptés.
- **Les pages n'importent jamais `db` directement** pour écrire : elles passent par les repositories (sinon ni audit, ni outbox, ni verrou). Seule exception prévue : la sauvegarde/restauration (agent F) qui lit/écrit toutes les tables via `db` et `TABLES`.
- Pas de fichier « barrel » (`index.ts` qui réexporte tout) : importez directement le module (`@/donnees/operations`, `@/ui/Bouton`…).
- Alias : `@/` → `src/`.

## 3. Conventions

### Langue et nommage
- Code, commentaires, messages, UI, tests : **français**. Identifiants en français sans accents (`montantCentimes`, `cloturerJournee`). Composants React en PascalCase français (`ChampMontant`).
- Typographie des textes affichés : apostrophe typographique `’`, guillemets « … », espace avant `:`.
- Pas d'`enum` TypeScript : tableaux `as const` + types dérivés (`OPERATEURS`, `Operateur`).

### Montants
- **Toujours des centimes entiers** (`…Centimes`). Saisie : `ChampMontant` (ou `parserMontant`). Affichage : `MontantAffiche` (ou `formaterMontant`). Ne jamais faire `x / 100` pour un calcul.
- `formaterMontant` utilise des espaces fines insécables (U+202F) : dans les tests, normalisez-les (`s.replace(/[  ]/g, ' ')`).

### Dates
- Horodatages (`dateHeure`, `creeLe`, …) : ISO 8601 **UTC** (`toISOString()`) ; les repositories normalisent toute entrée. Le tri lexicographique est donc chronologique.
- Jour : chaîne `YYYY-MM-DD` **locale** (type `Jour`), dérivée par `jourLocal(dateHeure)` et stockée dans `jour`.
- Formulaires : `SelecteurDateHeure` renvoie un ISO UTC ; `SelecteurDate` renvoie un `Jour`.

### Écritures, audit, outbox
- **Une écriture = une transaction Dexie** = enregistrement + entrée d'audit (append-only, résumé lisible en français, `avant`/`apres`) + entrée d'outbox. C'est fait par les repositories : n'écrivez jamais l'audit vous-même pour une entité gérée par un repository.
- `version` est incrémentée à chaque écriture ; passez `{ versionAttendue: op.version }` aux modifications depuis un formulaire d'édition pour détecter un conflit (autre onglet) → `ErreurConflitVersion`.
- Événements hors entités (sauvegarde, restauration, verrouillage…) : `journaliser({...})` (`donnees/audit.ts`) ou `mettreAJourParametres(modifs, { action: 'sauvegarde' | 'verrouillage', resume })`.
- Exports : utilisez `exporterCsv` / `exporterPdf` (`export/exporter.ts`) qui journalisent eux-mêmes.

### Erreurs
- Les repositories lèvent des **erreurs typées** (`donnees/erreurs.ts`) dont le `message` est prêt à afficher. Côté UI :
  ```ts
  try { await creerOperation(saisie); toast.succes('Opération enregistrée'); }
  catch (e) { toast.erreur(messageErreur(e)); }
  ```
- `ErreurValidation#parChamp()` donne les messages par chemin de champ (`montantCentimes`, `repartition`, …) pour les afficher sous les champs.
- Une erreur levée dans une transaction l'annule entièrement (rien n'est écrit).

### Confirmations et actions destructives
- Toute action destructive (annuler, supprimer, purger, rouvrir, annuler un lot) passe par `ConfirmerDialogue`, qui gère chargement, erreurs et fermeture. Motif/justification obligatoires via `justification={{ libelle, minimum }}` :
  - annulation : `LONGUEUR_MIN_MOTIF` (3) ; réouverture : `LONGUEUR_MIN_JUSTIFICATION` (10).
- Retour utilisateur via `useToast()` (région `aria-live`) ; même verbe dans le bouton et le toast (« Supprimer » → « Opération supprimée »).

### Formulaires
- État du formulaire : `useBrouillonFormulaire(cle, initial)` (sauvegarde auto, restauration). Après enregistrement réussi : `brouillon.effacer()`.
- Garde de sortie : `<DialogueQuitter modifie={brouillon.modifie} />` (beforeunload + blocage des navigations internes).
- Champs : composants de `ui/Champ.tsx`, `ui/ChampMontant.tsx`, `ui/SelecteurDate.tsx` (libellé, aide, erreur, `aria-*` gérés).

### Interface et design
- Direction « cahier de caisse » : papier froid, encre bleu-noir, accent **bleu stylo** (`bic`), et une seule signature visuelle : le **trait de marge rouge** (`.trait-marge`, utilisé par `EnTetePage` et `Carte registre`). Ne multipliez pas les effets.
- **Couleurs : uniquement les jetons sémantiques** (ils basculent seuls en mode sombre) : `bg-papier`, `bg-surface`, `bg-surface-2`, `text-encre`, `text-encre-douce`, `border-trait`, `border-trait-fort`, `bg-bic`/`text-bic`/`bg-bic-clair`/`text-sur-bic`, `text-negatif`, `text-succes`/`bg-succes-fond`, `text-attention`/`bg-attention-fond`, `text-critique`/`bg-critique-fond`, `bg-op-wu`/`bg-op-ria`/`bg-op-mg` (+ `text-`/`border-`). N'utilisez pas la palette Tailwind par défaut (`bg-blue-500`…).
- Chiffres : classe `chiffres` (Atkinson Hyperlegible Mono, tabulaires) ; tailles `text-montant`, `text-montant-lg`, `text-montant-xl`.
- Rayons : `rounded-champ`, `rounded-bouton`, `rounded-carte`. Ombre : `shadow-flottante` (éléments flottants seulement). Point de rupture PC : `pc:` (64 rem) ; `md:` (48 rem) pour tableau ⇄ cartes.
- Accessibilité (D-13) : cibles ≥ 44 px (`min-h-11`), focus visible (global), libellés explicites, `aria-live` pour les confirmations, navigation clavier, `prefers-reduced-motion` (global). Couleurs d'opérateurs neutres, jamais seules : toujours avec le libellé (`BadgeOperateur`).
- Pas d'`dangerouslySetInnerHTML` (interdit par ESLint). Pas de ressource externe (CSP).
- Graphiques Recharts : couleurs `COULEURS_OPERATEUR[op].css` (`var(--color-op-wu)`…), compatibles mode sombre.

### Performance (règles Vercel React)
- Pages chargées à la demande (déjà fait dans `routes.tsx`) ; bibliothèques lourdes en `import()` dynamique (jsPDF l'est déjà ; faire de même pour JSZip, PapaParse si possible, Recharts dans les pages qui l'utilisent — il est déjà hors du bundle initial car seules les pages l'importent).
- Dériver pendant le rendu plutôt que dans des effets ; filtres passés aux hooks comparés par valeur (pas besoin de `useMemo`).

## 4. Périmètres de fichiers (lot 2)

| Agent | Possède |
|---|---|
| B — opérations | `src/pages/TableauDeBord/**`, `src/pages/Operations/**` (`index.tsx` liste, `Nouvelle.tsx`, `Detail.tsx`), `src/pages/Corbeille/**` |
| C — journée/balances | `src/pages/Journee/**` (route `/journee` et `/journee/:jour`), `src/pages/Balances/**` |
| D — import CSV | `src/import-csv/**`, `src/pages/Imports/**` (`index.tsx`, `Profils.tsx`), `docs/IMPORT_CSV.md`, `docs/samples/**` |
| E — dépôts/recherche/audit | `src/pages/Depots/**` (`index.tsx`, `Nouveau.tsx`, `Detail.tsx`), `src/pages/Recherche/**`, `src/pages/Audit/**` |
| F — PWA/sécurité/sauvegarde | `src/pwa/**`, `src/securite/**`, `src/pages/Parametres/**`, `public/**`, `pwa.config.ts` |

- **Gardez les noms de fichiers de page existants et l'export par défaut** : `routes.tsx` n'a pas à changer. Vous pouvez ajouter des fichiers dans votre dossier (composants privés, tests).
- Fichiers partagés (socle, lot 1) : `src/domaine/**`, `src/donnees/**`, `src/export/**`, `src/ui/**`, `src/coquille/**`, `routes.tsx`, `chemins.ts`, `main.tsx`, `index.css`, configs. **Ne les modifiez pas** ; si un besoin manque, signalez-le dans votre rapport (ou ajoutez un module dans votre périmètre). Exception tolérée : un correctif minimal et isolé, à signaler explicitement.
- `src/securite/GardeVerrouillage.tsx` et `src/pwa/InvitationMiseAJour.tsx` sont déjà montés par `main.tsx` : F les remplace en **conservant les noms d'export**.

---

## 5. API du domaine (`src/domaine/`)

### 5.1 `types.ts`
Énumérations (`as const`) et types : `OPERATEURS`/`Operateur` (`'WU'|'RIA'|'MG'`), `TYPES_OPERATION`/`TypeOperation` (`'ENVOI'|'RECEPTION'`), `STATUTS_OPERATION`/`StatutOperation` (`'brouillon'|'validee'|'annulee'`), `STATUTS_DEPOT` (`'valide'|'annule'`), `STATUTS_JOURNEE` (`'ouverte'|'cloturee'`), `STATUTS_IMPORT` (`'brouillon'|'valide'|'annule'`), `STATUTS_LIGNE_IMPORT`, `MODES_FRAIS` (`'aucun'|'frais'|'frais_moins_commission'`), `ACTIONS_AUDIT`, `ENTITES_AUDIT`, `ENTITES_SYNCHRO`, `ACTIONS_SYNCHRO`, `CHAMPS_IMPORT`/`ChampImport` (`dateHeure, date, heure, operateur, type, montant, devise, frais, commission, reference, mtcn, client, commentaire, statut` — `statut` : statut de la transaction chez l'opérateur, sert à écarter les annulations, D-17), `ENCODAGES_IMPORT`, `SEPARATEURS_IMPORT`.

Interfaces (conformes à D-04) : `MetaEnregistrement`, `Operation`, `LigneRepartition`, `Depot`, `PieceJointe`, `Journee` (+ `EvenementJournee`, `ClotureFigee`, `MontantsFigesJournee`, `EnvoisFiges`, `TotauxFiges`), `ImportLot` (+ `RapportImport`, `LigneRapportImport`), `ProfilImport`, `AuditEntree`, `OutboxSynchro`, `Parametres` (+ `ParametresVerrouillage`, `PinVerrouillage`), `Instantane`.

Ajouts par rapport à D-04 (voir aussi §11) : `Operation.refNormalisee` (dérivé, indexé), `ImportLot.modifieLe/version`, `ImportLot.profilId: string | null`, `ProfilImport.description/predefini/creeLe/modifieLe`, `Parametres.derniereSauvegardeLe`, `Parametres.verrouillage` détaillé, `Instantane`. Tous facultatifs (sauvegardes v1 compatibles, aucun index) : `Operation.doublonPotentielDe` (D-17), `Journee.figee` (montants figés à la clôture, D-19), `EvenementJournee.figeeAnterieure` (réouverture, D-19), `Operation.demo` / `Depot.demo` / `Journee.demo` (`true` : données de démonstration, D-19). Action `refigeage` (revue K) : dans `ActionHistoriqueJournee` (événement de journée, avec `justification` et `figeeAnterieure`) et dans `ACTIONS_AUDIT`.

### 5.2 `schemas.ts` (Zod 4, messages en français)
- Briques : `schemaIdentifiant`, `schemaDateHeure` (ISO avec ou sans décalage), `schemaJour`, `schemaCentimes` (±`MONTANT_MAX_CENTIMES`), `schemaCentimesPositifs` et `schemaCentimesPositifsOuNuls` (≤ `MONTANT_MAX_CENTIMES`, revue #10), `schemaDevise`, `schemaOperateur`, `schemaTypeOperation`, `schemaCompteMasque`, `schemaClotureFigee` / `schemaMontantsFigesJournee` (D-19).
- Entités : `schemaOperation` (+ `schemaOperationBase` sans contrôle croisé), `schemaDepot` (+ `schemaDepotBase`), `schemaPieceJointe`, `schemaJournee`, `schemaImportLot`, `schemaRapportImport`, `schemaProfilImport`, `schemaAuditEntree`, `schemaOutboxSynchro`, `schemaParametres`, `schemaInstantane`. À utiliser pour valider une **restauration** ou un fichier JSON.
- Saisies : `schemaSaisieOperation` → `type SaisieOperation` ; `schemaSaisieDepot` (+ `schemaSaisieDepotChamps` pour `.partial()`) → `type SaisieDepot`.
- `TAILLE_MAX_PIECE_JOINTE_OCTETS` (10 Mo), `LONGUEUR_MAX` (`reference` 100, `client` 200, `commentaire` 2000, `motif` 500, `court` 100), `TYPES_MIME_PIECE_JOINTE` (liste blanche D-19 : JPEG, PNG, WebP, HEIC, HEIF, PDF), `TYPES_MIME_APERCU` (JPEG, PNG, WebP), `MESSAGE_TYPE_PIECE_JOINTE`, `estTypeMimeAutorise(type)` (liste blanche : saisie, affichage), `TYPE_MIME_TELECHARGEMENT_SEUL` (`application/octet-stream` : justificatif hors liste retypé à la restauration, revue K / D-16), `estTypeMimeStockable(type)` (liste blanche + ce type : schéma en base), `schemaNouvellePieceJointe` (saisie : liste blanche stricte), `messagesErreurZod(erreur): string[]`.

```ts
type SaisieOperation = {
  dateHeure: string; operateur: Operateur; type: TypeOperation; montantCentimes: number;
  devise?: string; fraisCentimes?: number; commissionCentimes?: number;
  reference?: string; mtcn?: string; client?: string; commentaire?: string;
  statut?: 'brouillon' | 'validee';          // défaut 'validee'
  importId?: string; ligneImport?: number;
};
type SaisieDepot = {
  dateHeure: string; montantCentimes: number; repartition: { operateur: Operateur; montantCentimes: number }[];
  devise?: string; reference?: string; banque?: string;
  compteMasque?: string;   // le repository masque toujours (seuls 4 caractères conservés)
  commentaire?: string; pieceJointeId?: string;
};
```

### 5.3 `montants.ts`
| Fonction | Rôle |
|---|---|
| `parserMontant(texte, { separateurDecimal?: ',' \| '.' \| 'auto' }): { ok: true; centimes } \| { ok: false; erreur }` | « 1 234,56 », « 1234.5 », « 1.234,56 », « 1,234.56 », « -12 », « −12 », « (12,00) », « 12 € », « €12 », « 12 EUR », espaces insécables, apostrophes. Arrondi au centime (demi en s'éloignant de zéro). En `auto`, une virgule unique est décimale ; « 1.234 » = 1 234 €. |
| `formaterMontant(centimes, devise = 'EUR', { signe?: 'auto' \| 'toujours' })` | « 1 234,56 € » (Intl fr-FR, exact, sans flottant). |
| `centimesVersTexteDecimal(centimes, ',' \| '.')` | « 1234,56 » (CSV, pré-remplissage). |
| `sommeCentimes(iterable)` | Somme avec contrôle d'entiers et de débordement (lève `RangeError`). |
| `estCentimes(x)` | Garde de type entier sûr. |
| `MONTANT_MAX_CENTIMES` | 99 999 999 999. |

### 5.4 `dates.ts`
`type Jour = string` (`YYYY-MM-DD`), `interface Periode { debut: Jour; fin: Jour }` (bornes incluses).

`jourLocal(iso|Date)`, `aujourdhui(maintenant?)`, `maintenantIso()`, `normaliserDateHeure(x)` (→ ISO UTC), `dateHeureLocaleVersIso(jour, 'HH:mm[:ss]')`, `jourVersDate(jour)`, `estJourValide(s)`, `decalerJour(jour, n)`, `decalerMois(jour, n)`, `veille(jour)` (J-1), `memeJourSemainePrecedente(jour)` (J-7), `memeJourMoisPrecedent(jour)` (M-1, calé fin de mois), `debutSemaine`/`finSemaine` (lundi → dimanche), `debutMois`/`finMois`, `cleMois(jour)` (`YYYY-MM`), `joursEntre(debut, fin)`, `heureLocale(iso)`, `estDansLeFutur(iso, maintenant?)`.

Formatage : `formaterJour(jour, 'court' | 'long' | 'complet' | 'abrege')` → « 01/12/2026 » | « 1 décembre 2026 » | « mardi 1 décembre 2026 » | « mar. 1 déc. » ; `formaterDateHeure(iso)` → « 01/12/2026 14:05 » ; `formaterHeure(iso)` ; `formaterMois('2026-12')` → « décembre 2026 ».

Périodes : `PERIODES_PREDEFINIES` (`aujourdhui, hier, 7jours, 30jours, semaine, semainePrecedente, mois, moisPrecedent`), `LIBELLES_PERIODE`, `periodePredefinie(nom, maintenant?) : Periode`.

### 5.5 `operateurs.ts`
`OPERATEURS_ORDONNES`, `LIBELLES_OPERATEUR` (« Western Union », « RIA », « MoneyGram »), `LIBELLES_COURTS_OPERATEUR`, `COULEURS_OPERATEUR[op] = { css: 'var(--color-op-wu)', hex }` (bleu pétrole / vert olive / prune — neutres), `LIBELLES_TYPE`, `LIBELLES_STATUT_OPERATION`, `LIBELLES_STATUT_DEPOT`, `LIBELLES_STATUT_JOURNEE`, `LIBELLES_STATUT_IMPORT`, `estOperateur(x)`, `libelleOperateur(op)`, `masquerCompte(saisie) → '•••• 1234' | undefined`, `PREFIXE_COMPTE_MASQUE`.

### 5.6 `parametres.ts`
`PARAMETRES_PAR_DEFAUT` (D-06, gelé), `parametresParDefaut()` (copie), `fusionnerParametres(inconnu): Parametres` (complète/corrige champ par champ — utile à la restauration), `deviseGeree(p)` (= `deviseParDefaut`, EUR par défaut).

### 5.7 `texte.ts`
`normaliserTexteRecherche(s)` (minuscules, sans accents), `nettoyerTexte(s)` (trim, `''` → `undefined`), `pluriel(n, 'opération')`.

### 5.8 `doublons.ts` (D-08)
- `normaliserReference(ref)` : majuscules, sans espaces ni tirets.
- `referenceDoublon({ mtcn, reference })` : MTCN normalisé, sinon référence normalisée, sinon `''`.
- `empreinteOperation(op)` : `operateur|type|montantCentimes|jour|refNormalisee`.
- `detecterDoublons(candidat, existantes, parametres) → { niveau: 'fort' | 'probable' | null; forts; probables }` (ignore l'opération elle-même via `id`, les supprimées et les annulées ; compte les brouillons).
- `trouverPairesDoublons(operations, parametres) → { niveau, ids: [a, b] }[]` (O(n log n), pour les alertes ou un écran de contrôle).

### 5.9 `calculs/balances.ts` (D-05)
Types : `ParametresCalcul` (un `Parametres` complet convient), `OperationCalcul`, `DepotCalcul`, `BalancesCentimes { parOperateurCentimes: Record<Operateur, number>; globaleCentimes }`, `Mouvement { horodatage, jour, source: 'operation'|'depot', sourceId, operateur, nature: 'ENVOI'|'RECEPTION'|'DEPOT', montantCentimes, fraisCentimes, reference?, variationCentimes, balanceApresCentimes, balanceGlobaleApresCentimes }`.

| Fonction | Rôle |
|---|---|
| `estOperationComptee(op, p)` | validée + non supprimée + devise gérée. |
| `estDepotCompte(d, p)` | valide + non supprimé + devise gérée. |
| `partFrais(op, p)` | 0 / frais / frais − commission selon `fraisDansBalance[op.operateur]`. |
| `variationOperation(op, p)` | ENVOI : `+montant + partFrais` ; RÉCEPTION : `−montant` ; 0 si non comptée. |
| `variationsDepot(d, p)` | `[{ operateur, variationCentimes (<0), montantCentimes }]`, vide si `depotsReduisentBalance = false`. |
| `journalBalance(ops, depots, p)` | Mouvements chronologiques (départage : opérations avant dépôts, puis id) avec balances cumulées. **Toute balance affichée doit en provenir.** |
| `calculerBalances(ops, depots, p, { jusquAuJour?, avantLeJour? })` | Balances (inclusif / exclusif). |
| `balancesDepuisJournal(journal, options)` | Idem à partir d'un journal déjà calculé. |
| `indexBalancesParJour(ops, depots, p) → { finDeJour(jour), ouverture(jour) }` | Requêtes répétées en O(log n). |
| `agregerParPeriode(journal, 'jour' \| 'semaine' \| 'mois', { remplirTrous?, debut?, fin? }) → PointPeriode[]` | Pour les graphiques : `{ cle, debut, fin, variationParOperateurCentimes, variationGlobaleCentimes, balanceFinParOperateurCentimes, balanceFinGlobaleCentimes, nombreMouvements }`. Avec `debut`, la balance antérieure est reportée. |
| `balancesVides()`, `recordOperateursVide()` | Valeurs neutres. |

### 5.10 `calculs/journee.ts`
- `recapJournee(jour, ops, depots, journee | undefined, p) → RecapJournee` (`journee : JourneeRecap` = statut, constatées et `figee?`) :
  `{ jour, statut, parOperateur: Record<Operateur, RecapOperateurJournee>, global: RecapOperateurJournee, nombreOperations, nombreValidees, nombreBrouillons, nombreAnnulees, nombreDevisesNonGerees, aDesEcarts, figee, depotsReduisentBalance, ecartDepuisCloture }` avec
  `RecapOperateurJournee = { ouvertureCentimes, envois: { nombre, totalCentimes, fraisCentimes, commissionCentimes, impactBalanceCentimes }, receptions: { nombre, totalCentimes }, depots: { nombre, totalCentimes }, clotureCalculeeCentimes, constateeCentimes: number | null, ecartCentimes: number | null, ecartHorsTolerance }`.
  Clôture calculée = ouverture + `envois.impactBalanceCentimes` − réceptions − dépôts (si D-05.6). `global.constateeCentimes` n'est renseignée que si les 3 opérateurs ont une constatée ; `global.ecartCentimes` = somme des écarts disponibles. Passez **toutes** les opérations (le récap compte aussi brouillons et annulées du jour).
  **D-19** : pour une journée **clôturée** qui porte `figee`, les montants (ouverture, totaux, clôture calculée) sont ceux figés, les écarts se mesurent sur la clôture figée, `figee = true`, `depotsReduisentBalance` = paramètre de la clôture, et `ecartDepuisCloture = { parOperateur, globalCentimes, parametresModifies, montantsModifies, causes: { ecritures, parametres } }` (clôture calculée : recalcul actuel − figé). Revue K : `montantsModifies` (un montant recalculé — ouverture, totaux, clôture — diffère d'un montant figé) est le seul critère d'un écart à signaler ; `parametresModifies` peut être vrai sans effet chiffré ; `causes` est obtenu en recalculant avec les paramètres de la clôture. Sinon (journée ouverte, ou clôturée sans `figee`) : recalcul, `figee = false`, `ecartDepuisCloture = null`.
- `figerCloture(jour, ops, depots, p, le) → ClotureFigee` : montants du récapitulatif calculé à cet instant + paramètres de calcul (utilisé par `cloturerJournee` et la démonstration).
- `parametresDeCloture(figee, p)` : `p` avec la devise, `fraisDansBalance` et `depotsReduisentBalance` de la clôture.
- `retirerDeClotureFigee(jour, figee, ops, depots, le) → ClotureFigee | null` (revue K) : soustrait d'une clôture figée la part d'un sous-ensemble d'enregistrements (calculée seule, avec les paramètres de la clôture) ; `null` si ce sous-ensemble ne contribue à aucun montant. Utilisé par le retrait de la démonstration.
- `comparerRecaps(courant, reference)` et `comparerJournees(jour, ops, depots, journees, p) → { veille, semainePrecedente, moisPrecedent }`, chaque comparaison = `{ jour, jourReference, parOperateur, global }` d'indicateurs `Delta { courant, reference, difference, variationPourcent | null }` (`envoisNombre`, `envoisTotal`, `receptionsNombre`, `receptionsTotal`, `depotsTotal`, `clotureCalculee`).
- `comparerDepotsAttendus(periode, ops, depots, p) → { debut, fin, parOperateur: { attenduCentimes, deposeCentimes, ecartCentimes }, global, nombreDepots }` (écart = déposé − attendu ; fonctionne même si les dépôts ne réduisent pas la balance).

### 5.11 `alertes.ts` (D-07)
`detecterAlertes({ maintenant, parametres, operations, depots, journees, lotsImport }) → Alerte[]`, triées critique → attention → info.
`Alerte = { id (stable « type:clé »), niveau: 'critique'|'attention'|'info', type, message, lien?, entiteIds? }`. Types : `ecart_rapprochement` (critique, par journée ; mesuré sur la clôture figée d'une journée clôturée, D-19), `doublon_potentiel` (fort = critique, probable = attention, par paire ; plus une alerte « attention » par opération marquée `doublonPotentielDe` à l'import dont l'original est actif, D-17), `operation_incoherente` (par opération, raisons regroupées ; brouillons > 24 h regroupés en une alerte `operation_incoherente:brouillons`), `solde_negatif` (par opérateur), `import_erreurs` (par lot), `journee_non_cloturee` (une alerte regroupant les jours, lien vers le plus ancien), `sauvegarde_ancienne`, `cloture_modifiee` (attention, D-19 : journée clôturée dont l'ouverture ou la clôture calculée recalculée diffère des montants figés — un paramètre modifié sans effet chiffré ne compte pas, revue K ; une par journée, regroupées en `cloture_modifiee:groupe` au-delà de 3, lien vers la plus ancienne). `LIBELLES_TYPE_ALERTE`, `NIVEAUX_ALERTE`, `TYPES_ALERTE`.

---

## 6. API des données (`src/donnees/`)

### 6.1 `db.ts`
`db` (instance Dexie typée), `creerBase(nom)`, `NOM_BASE`, `SCHEMA_V1`, `TABLES` (`operations, depots, piecesJointes, journees, importLots, profilsImport, audit, outbox, parametres, instantanes, synchro, revisionsSynchro`), `SCHEMA_V2` (v2 : ajout des tables locales `synchro` et `revisionsSynchro`, clé `cle`, jamais sauvegardées ni synchronisées), `viderBase()`.

Index (v1) :
| Table | Clé | Index |
|---|---|---|
| operations | `id` | `jour, dateHeure, operateur, type, statut, importId, empreinte, mtcn, reference, refNormalisee, supprimeLe, modifieLe, [jour+dateHeure], [operateur+refNormalisee], [operateur+dateHeure], [statut+jour]` |
| depots | `id` | `jour, dateHeure, statut, supprimeLe, pieceJointeId, [jour+dateHeure]` |
| piecesJointes | `id` | `creeLe` |
| journees | `jour` | `statut` |
| importLots | `id` | `importeLe, statut, empreinteFichier, profilId` |
| profilsImport | `id` | `nom` |
| audit | `id` (chronologique : `<ISO>_<compteur>_<aléa>`) | `horodatage, action, entite, entiteId, [entite+entiteId]` |
| outbox | `++id` | `horodatage, [entite+entiteId]` |
| parametres | `cle` (`'parametres'`) | — |
| instantanes | `id` | `creeLe, jour` |

Rappels IndexedDB : `null`/`undefined` ne sont pas indexés (`where('supprimeLe').above('')` = éléments en corbeille). Évolution : ajouter `db.version(2).stores(...)` + `.upgrade()`, ne jamais modifier la v1.

### 6.2 `erreurs.ts`
`ErreurMetier` (classe mère, `code`), `ErreurJourneeCloturee` (`jours`, `jour`), `ErreurValidation` (`problemes: { chemin, message }[]`, `parChamp()`), `ErreurIntrouvable` (`entite`, `id`), `ErreurConflitVersion`, `ErreurEtatInvalide`, `ErreurDonneesExistantes`, `messageErreur(e): string` (message métier, ou message générique rassurant, ou quota dépassé).

### 6.3 `pagination.ts`
`Pagination { offset?: number; limite?: number }` (défaut 0 / `LIMITE_PAR_DEFAUT` = 50), `PageResultat<T> { elements, total, offset, limite }`.

### 6.4 `operations.ts`
| Fonction | Contrat |
|---|---|
| `creerOperation(saisie: SaisieOperation): Promise<Operation>` | Validée par défaut. Dérive `jour`, `refNormalisee`, `empreinte`, normalise la date, nettoie les textes. Verrou. |
| `modifierOperation(id, modifs: ModificationsOperation, { versionAttendue? })` | Brouillon ou validée seulement (annulée/corbeille → `ErreurEtatInvalide`). Verrou sur l'ancien ET le nouveau jour. `''` efface un champ texte. |
| `validerOperation(id, opts?)` | brouillon → validée. |
| `annulerOperation(id, motif, opts?)` | motif ≥ `LONGUEUR_MIN_MOTIF` (3). Reste visible, ne compte plus. |
| `supprimerOperation(id, opts?)` | Corbeille (`supprimeLe/Par`). |
| `restaurerOperation(id, opts?)` | Sort de la corbeille (verrou). |
| `purgerOperations(ids): Promise<number>` / `purgerOperation(id)` | Suppression définitive **depuis la corbeille uniquement** ; audit conservé (`avant`). Autorisée même si la journée est clôturée (l'opération ne comptait plus). |
| `obtenirOperation(id)` | `Operation \| undefined`. |
| `listerOperations(filtres?, { offset?, limite?, tri? })` | `PageResultat<Operation>`. `tri` : `date_desc` (défaut), `date_asc`, `montant_desc`, `montant_asc`. |
| `predicatOperations(filtres)` | Le même filtre en mémoire (réutilisable). |
| `listerOperationsDuJour(jour)` | Non supprimées, tous statuts, chronologique. |
| `listerToutesOperations()` / `listerOperationsValidees()` | Bases de calcul (le domaine filtre). |
| `trouverDoublonsPotentiels(saisie & { id? })` | `ResultatDoublons<Operation>` — à appeler avant d'enregistrer une saisie. |
| `construireOperation(saisie, ctx)`, `decrireOperation(op)` | Utilitaires (import, audit). |

`FiltresOperations = { debut?, fin?, operateurs?, types?, statuts?, montantMinCentimes?, montantMaxCentimes?, texte?, importId?, supprimees?: 'exclure' (défaut) | 'inclure' | 'seulement' }` — tous combinables. `texte` cherche (sans accents ni casse) dans référence, MTCN (aussi sous forme normalisée : « 123-456 » trouve « 123456 »), client, commentaire, motif.

### 6.5 `depots.ts` et `piecesJointes.ts`
| Fonction | Contrat |
|---|---|
| `creerDepot(saisie: SaisieDepot, { pieceJointe?: Blob \| File })` | Somme de la répartition = montant (sinon `ErreurValidation` sur `repartition`), opérateur unique par ligne, compte masqué automatiquement, justificatif écrit dans la même transaction. Verrou. |
| `modifierDepot(id, modifs: ModificationsDepot, { versionAttendue?, pieceJointe?: Blob \| null })` | Champ absent = inchangé ; champ facultatif à `null` = effacé (`CHAMPS_DEPOT_EFFACABLES` : `reference`, `banque`, `compteMasque`, `commentaire`) ; `null` sur un champ obligatoire = `ErreurValidation`. `pieceJointe` : Blob = remplacer, `null` = retirer, absent = inchangé. |
| `annulerDepot(id, motif)`, `supprimerDepot(id)`, `restaurerDepot(id)`, `purgerDepots(ids)`, `purgerDepot(id)` | Comme les opérations (la purge supprime aussi le justificatif). |
| `obtenirDepot(id)`, `listerDepots(filtres?, { offset?, limite?, croissant? })`, `predicatDepots(filtres)`, `listerTousDepots()`, `decrireDepot(d)` | `FiltresDepots = { debut?, fin?, operateurs? (au moins une ligne), statuts?, texte? (référence, banque, commentaire), supprimees? }`. |
| `preparerPieceJointe(fichier, nom?)`, `ajouterPieceJointe(fichier, nom?)`, `obtenirPieceJointe(id)`, `supprimerPieceJointe(id)`, `TYPES_PIECE_JOINTE_ACCEPTES` (liste blanche, pour `accept`), `TYPES_PHOTO_ACCEPTES` (caméra), `TAILLE_MAX_PIECE_JOINTE_OCTETS` | JPEG, PNG, WebP, HEIC/HEIF ou PDF, ≤ 10 Mo (D-19). Affichage : URL d'un Blob **retypé** avec le type vérifié (`PieceJointeVue`) ; un type hors liste (données antérieures) n'est jamais ouvert ni affiché, seulement téléchargé en `application/octet-stream`. La CSP autorise `blob:` pour les images ; pour un PDF, proposer « Ouvrir » (nouvel onglet) ou « Télécharger », **pas d'iframe**. |

### 6.6 `journees.ts`
| Fonction | Contrat |
|---|---|
| `obtenirJournee(jour)` | Journée enregistrée ou journée ouverte **virtuelle** (version 0, non écrite : sûr dans `useLiveQuery`). Les écritures la créent à la volée. |
| `listerJournees({ debut?, fin? }?)` | Journées enregistrées triées. |
| `saisirConstatee(jour, { WU?: number \| null, … }, commentaire?)` | Fusionne les constatées (`null` retire). Interdit si clôturée. Historique + audit. |
| `cloturerJournee(jour, commentaire?)` | Refuse le futur et la double clôture. **Fige** les montants (`figee`, D-19) à partir de l'historique lu dans la même transaction (opérations et dépôts ≤ jour). |
| `rouvrirJournee(jour, justification)` | justification ≥ `LONGUEUR_MIN_JUSTIFICATION` (10), tracée dans l'historique et l'audit. Retire `figee` et la garde dans l'événement (`figeeAnterieure`). |
| `journeesClotureesApres(jour) → { jour, figee }[]` | Journées clôturées postérieures (triées) : celles dont l'ouverture changerait (confirmation D-19 : `pages/Journee/ConfirmationAnterieure.tsx`) ; `figee` distingue les montants conservés (écart signalé) des journées clôturées avant D-19 (recalculées), revue K. `joursCloturesApres(jour)` : leurs seuls jours. |
| `estJourneeCloturee(jour)`, `joursClotures(jours): Set<Jour>` | Pré-contrôles (ex. import : marquer en erreur les lignes de jours clôturés). |
| `verifierJoursModifiables(jours)` | Verrou utilisé dans les transactions des repositories. |

**Verrou** : toute création/modification/annulation/suppression/restauration d'opération ou de dépôt daté d'un jour clôturé — y compris un déplacement vers ou depuis ce jour — lève `ErreurJourneeCloturee`, tout comme la validation/annulation d'un lot d'import qui touche ce jour.

### 6.7 `audit.ts`
`journaliser({ action, entite, entiteId?, resume, avant?, apres? })` (événement libre, sa propre transaction), `journaliserExport({ format: 'csv'|'pdf'|'json'|'zip', objet, nombreLignes, filtres? })`, `listerAudit(filtres?, pagination?)` (du plus récent au plus ancien ; `FiltresAudit = { debut?, fin?, actions?, entites?, entiteId?, texte?, poste? }` ; `poste` : contient, sans accents ni casse, appliqué par la requête comme les autres filtres), `historiqueEntite(entite, entiteId)` (chronologique). Aucune fonction de modification ou de suppression : le journal est append-only.

### 6.8 `parametres.ts`
`lireParametres()` (complétés par les défauts), `mettreAJourParametres(modifs | (actuels) => modifs, { action?, resume?: string | (apres) => string })` (validation Zod complète, audit avec le hachage du PIN masqué, outbox, version+1 ; la forme fonction relit les paramètres dans la transaction d'écriture — compteur d'échecs du PIN, revue #16), `parametresPourAudit(p)`.

### 6.9 `importLots.ts` et `profilsImport.ts`
- `creerOperationsEnLot({ nomFichier, tailleOctets, empreinteFichier, profilId, rapport }, saisies: SaisieOperationImportee[]) → { lot, operations }` : lot `brouillon` + opérations forcées en `brouillon` avec `importId` (et `ligneImport` fourni), **une transaction**, échec total si un jour est clôturé. `SaisieOperationImportee` = `SaisieOperation & { doublonPotentiel?: { operationId } | { ligne } }` : la marque `Operation.doublonPotentielDe` est posée (id de l'opération répétée, ou de l'autre ligne du lot, D-17). Une entrée d'audit `import` pour le lot (pas une par ligne).
- `apercuValidationLot(lotId, { validerAussi? }) → { aValider, enAttente: OperationEnAttente[] }` : ce que ferait la validation (aucune écriture) ; `OperationEnAttente = { operation, doublons, motif }`.
- `validerLot(lotId, { validerAussi? }) → { lot, nombreOperations, enBrouillon: OperationEnAttente[] }` : relance la détection contre les opérations validées ; brouillons sans doublon → validés ; une opération marquée (marque encore valable) ou nouvellement repérée reste en brouillon, reçoit la marque et figure dans `enBrouillon`. `validerAussi` (id → ids des doublons **présentés**) valide nommément, sauf si un autre doublon est apparu depuis. Lot `valide`. Seul un lot brouillon.
- `annulerLot(lotId, motif?) → { lot, nombreOperations }` : toutes les opérations non supprimées du lot → corbeille ; lot `annule` (depuis brouillon ou validé).
- `obtenirLot(id)`, `listerLots()` (récent d'abord), `trouverLotsParEmpreinte(sha256)` (détection de réimport).
- Moteur (`src/import-csv/importeur.ts`) : `analyserImport(tableau, configuration, { activation?, corrections?, forcerLignes?, maintenant?, surProgression? })` (`forcerLignes`, ex-`forcerDoublons` : doublons certains et transactions annulées à importer quand même ; l'historique est lu via `operationsPourCalcul()`, cache partagé D-18), `importerEnBrouillon(demande)` (refuse une analyse portant un problème général : `TableauCsv.erreurs`, guillemets), `apercuValidationImport(lotId, options)`, `validerImport(lotId, options)`, `annulerImport(lotId, motif)`. Règles de validation : `src/import-csv/validation/regles.ts` (dont `transaction_annulee`, `colonnes_incoherentes`, `saut_de_ligne`, `type_signe_incoherent` — avertissement quand un type explicite d'envoi est contredit par un montant négatif avec « type selon le signe », D-19).
- Profils : `creerProfil(donnees, { id? })` (id fixe pour les prédéfinis), `modifierProfil(id, modifs)`, `supprimerProfil(id)` (refusé si `predefini`), `obtenirProfil(id)`, `listerProfils()` (tri alphabétique), `type DonneesProfil`.

### 6.10 `demo.ts`
`chargerDonneesDemo({ maintenant? }) → { operations, depots, journeesCloturees }` (D-19 : refusé si la base n'est pas **totalement vide** — aucune opération, aucun dépôt, aucune journée, aucun lot ; chaque enregistrement porte `demo: true` ; journées clôturées avec montants figés) : ~30 jours réalistes (≈ 350 opérations) sur les 3 opérateurs, dépôts lundi/mercredi/vendredi, journées passées clôturées sauf la veille, **un écart** (J-6, WU −20 €), **un doublon fort** (même MTCN, J-4), un brouillon du jour. Journal d'audit rempli comme si l'application avait servi : une création par opération et par dépôt, « balances constatées » et « clôture » par journée clôturée (datées de l'événement), plus une entrée « Chargement des données de démonstration ». Déterministe. Lève `ErreurDonneesExistantes` si la base n'est pas vide. `compterDonneesDemo() → { operations, depots, journees }` ; `apercuRetraitDemo() → { journeesARefiger }` (lecture seule, pour la confirmation) ; `retirerDonneesDemo() → { operations, depots, journees, journeesConservees, journeesRefigees }` : suppression définitive des seuls enregistrements `demo` (journées clôturées comprises, justificatifs compris), une transaction, une entrée d'audit `purge` ; une journée de démonstration qui contient aussi des données réelles est conservée (marque retirée) ; revue K : dans la même transaction, les journées clôturées qui restent et dont les montants figés incluaient la démonstration sont refigées sans elle (`retirerDeClotureFigee`), avec un événement d'historique `refigeage` (justification `JUSTIFICATION_REFIGEAGE_DEMO`, ancien figeage dans `figeeAnterieure`) et une entrée d'audit `refigeage` par journée. Interface : Paramètres › Données de démonstration (`useEtatDemo()`).

### 6.11 `hooks.ts` (réactifs : toute écriture rafraîchit les composants, même depuis un autre onglet)
Convention : `undefined` = chargement ; `null` = introuvable (hooks par id). Les objets de filtres sont comparés par valeur.

Les hooks de calcul (balances, journal, récapitulatif, comparaisons, alertes) et les totaux / recherches de pages lisent l'historique via `cacheCalcul.ts` : `operationsPourCalcul()`, `depotsPourCalcul()`, `journeesPourCalcul()`, `lotsPourCalcul()` renvoient un tableau **partagé** (ne pas le modifier), lu une seule fois et invalidé par l'événement Dexie `storagemutated` (écritures locales et des autres onglets). Ils enregistrent eux-mêmes la dépendance de la requête réactive appelante (un `count()` sur la table). Pour un nouveau calcul sur tout l'historique, utilisez-les plutôt que `db.operations.toArray()` : voir `docs/PERFORMANCE.md`.

| Hook | Retour |
|---|---|
| `useParametres()` | `Parametres` |
| `useOperations(filtres?, pagination?)` | `PageResultat<Operation>` |
| `useOperation(id)` | `Operation \| null` |
| `useOperationsDuJour(jour)` | `Operation[]` |
| `useDepots(filtres?, pagination?)` / `useDepot(id)` / `usePieceJointe(id)` | — |
| `useJournee(jour)` / `useJournees(periode?)` | `Journee` (virtuelle si absente) / `Journee[]` |
| `useBalancesCourantes()` | `BalancesCentimes` |
| `useJournalBalance({ debut?, fin?, operateurs? })` | `Mouvement[]` (journal complet filtré : balances cumulées exactes) |
| `useRecapJournee(jour)` | `RecapJournee` |
| `useComparaisonsJournee(jour)` | `{ veille, semainePrecedente, moisPrecedent }` |
| `useComparaisonDepots(periode)` | `ComparaisonDepotsAttendus` |
| `useAlertes()` | `Alerte[]` |
| `useAudit(filtres?, pagination?)` | `PageResultat<AuditEntree>` |
| `useCorbeille()` | `{ operations, depots }` (plus récemment supprimés d'abord) |
| `useLotsImport()` / `useLotImport(id)` / `useProfilsImport()` | — |
| `useNombreOperations()` | `number` (corbeille incluse) |
| `useEtatDemo()` | `{ baseVide, demo: { operations, depots, journees } }` (D-19, via le cache partagé) |

### 6.12 Sauvegarde et restauration (`src/sauvegarde/`)
- `genererFichierSauvegarde(options) → { blob, nomFichier, meta, piecesTelechargementSeul }` : `piecesTelechargementSeul` = justificatifs d'un format non pris en charge, restaurables en téléchargement seulement (revue K) — à signaler (`messagePiecesTelechargementSeul(n, 'export' | 'restauration')`). `compterPiecesTelechargementSeul(pieces)` (`format.ts`) sert aussi à l'aperçu de restauration.
- `exporterSauvegarde({ format, motDePasse? }, { selecteur?, telecharger? }) → { statut: 'enregistree' | 'telechargee', fichier } | { statut: 'annulee' }` (revue #19) : avec `showSaveFilePicker` (ouvert avant la génération, pendant l'activation utilisateur), la date de dernière sauvegarde est mise à jour **après** l'écriture réussie ; sinon téléchargement et statut `telechargee` — l'interface demande « Le fichier a-t-il bien été enregistré ? » puis appelle `enregistrerSauvegardeEffectuee(meta, { format, chiffre })`.
- `lireFichierSauvegarde(blob)` (empreinte SHA-256 du fichier dans `SauvegardeValidee.empreinteFichier`, ou `empreinteFichier` à passer à `dechiffrerFichierSauvegarde(enveloppe, motDePasse, empreinteFichier)`), validation complète (montants bornés, `jour` cohérent avec `dateHeure` sinon refus, dérivés recalculés). Un justificatif hors liste blanche est retypé `application/octet-stream` (téléchargement seul) et listé dans `SauvegardeValidee.piecesRetypees: { id, nom, typeMimeOrigine }[]` (revue K, D-16) ; la restauration le trace dans l'audit.
- `restaurerSauvegarde(s, { instantaneAvant?, origine? }) → { compteurs, instantaneSecurite, entreesAuditAjoutees, entreesAuditDivergentes }` : données métier remplacées en une transaction, **audit local conservé et fusionné** (D-16), entrée `restauration_sauvegarde` avec empreinte, date annoncée et compteurs avant/après. Instantanés : `NOMBRE_INSTANTANES_CONSERVES` (7, quotidiens/manuels) + `NOMBRE_INSTANTANES_AVANT_RESTAURATION` (3, hors rotation).
- Verrouillage (`src/securite/`) : `CANAL_VERROUILLAGE` (BroadcastChannel) — « Verrouiller maintenant » verrouille tous les onglets (revue #16). `tenterDeverrouillage` réserve l'essai (temporisation vérifiée et compteur incrémenté dans une transaction) **avant** la vérification PBKDF2 (revue K).

---

## 7. API d'export (`src/export/`)

- `ColonneExport<T> = { entete; type?: 'texte' | 'montant' | 'dateHeure' | 'jour' | 'nombre'; valeur: (ligne: T) => string | number | null | undefined; alignement? }` — **la même définition sert au CSV et au PDF**. Les montants sont donnés en centimes.
- `csv.ts` : `genererCsv(colonnes, lignes, { bom? })`, `genererBlobCsv(colonnes, lignes)`, `formaterCellule(valeur, type, 'csv' | 'pdf')`, `protegerFormule(texte)`, `texteCompatiblePdf(texte)`, `BOM`, `SEPARATEUR_CSV`, `FIN_DE_LIGNE_CSV`. Format D-10 : `;`, UTF-8 avec BOM, CRLF, « 1234,56 », « 01/12/2026 14:05 », injection de formules neutralisée (préfixe `'`) sauf montants.
- `pdf.ts` : `genererPdfTableau({ titre, sousTitre?, colonnes, lignes, totaux?: (string | null)[], orientation?: 'portrait' | 'paysage', piedDePage? }): Promise<Blob>` — A4, en-tête bleu, lignes alternées, « Page n / N », jsPDF chargé à la demande.
- `colonnes.ts` : `colonnesOperations` (15 colonnes), `colonnesOperationsPdf` (8 colonnes, portrait), `colonnesDepots` (avec parts WU/RIA/MG), `colonnesJournalBalance`, `colonnesRecapJournee` + `lignesRecapJournee(recap)` (une ligne par opérateur + « Total » ; colonnes « Part des frais dans la balance » et « Dépôts déduits de la balance » : ouverture + envois + part des frais − réceptions − dépôts déduits = clôture calculée, revue #15).
- `telechargement.ts` : `telechargerBlob(blob, nomFichier)`, `nomFichierExport('Opérations du jour', 'csv')` → `operations-du-jour_2026-12-01_1405.csv`.
- `exporter.ts` (**à privilégier dans les pages**) : `exporterCsv({ colonnes, lignes, nomFichier, objet, filtres? })`, `exporterPdf({ …, titre, sousTitre?, totaux?, orientation? })` — génère, télécharge, **journalise dans l'audit**.

---

## 8. API de l'interface (`src/ui/`)

| Composant | Props principales |
|---|---|
| `Bouton` (`Bouton.tsx`) | `variante?: 'principal' \| 'secondaire' \| 'discret' \| 'danger'`, `taille?: 'normal' \| 'grand'`, `icone?`, `pleineLargeur?`, `chargement?` + attributs `<button>` (type `button` par défaut). |
| `LienBouton` | Lien react-router stylé en bouton (mêmes props visuelles + `to`). `classesBouton(opts)` pour styler autre chose. |
| `Carte` | `titre?`, `niveauTitre?: 2 \| 3`, `actions?`, `registre?` (trait de marge), `sansMarge?`, `as?`. |
| `Champ` (`Champ.tsx`) | Enveloppe générique : `libelle`, `aide?`, `erreur?`, `obligatoire?`, `libelleMasque?`, `children: (a11y) => <contrôle {...a11y} />`. |
| `ChampTexte` | Props du `Champ` + attributs `<input>` (`value`, `onChange`, `type`…), `classeSaisie?`. |
| `ChampMontant` (`ChampMontant.tsx`) | `libelle`, `valeurCentimes: number \| null`, `onChange(centimes \| null, { invalide })` (`invalide` : texte présent mais illisible — à ne jamais traiter comme un effacement, revue #13), `aide?`, `erreur?`, `obligatoire?`, `autoriserNegatif?`, `symbole?` (« € »), `taille?: 'normal' \| 'grand'`. Pavé numérique mobile, reformatage à la sortie, erreur de format affichée après sortie du champ. `texteSaisieMontant(c)`. |
| `Selecteur<V>` | `libelle`, `options: { valeur, libelle, desactivee? }[]`, `valeur: V \| ''`, `onChange(v)`, `optionVide?`. |
| `ZoneTexte` | Props du `Champ` + attributs `<textarea>`. |
| `CaseACocher` | `libelle`, `aide?`, `coche`, `onChange(coche)`. |
| `SelecteurDate` (`SelecteurDate.tsx`) | `libelle`, `valeur: Jour` (`''` = vide), `onChange(jour)`, `min?`, `max?`. |
| `SelecteurDateHeure` | `libelle`, `valeurIso: string \| null`, `onChange(iso \| null)` (heure locale ⇄ ISO UTC). |
| `Badge` (`Badge.tsx`) | `ton?: 'neutre' \| 'bic' \| 'succes' \| 'attention' \| 'critique'`, `icone?`. |
| `BadgeOperateur` | `operateur`, `format?: 'court' \| 'long'`. Constantes `FONDS_OPERATEUR`, `TEXTES_OPERATEUR`, `BORDURES_OPERATEUR`. |
| `BadgeStatut` | `entite: 'operation' \| 'depot' \| 'journee' \| 'import'`, `statut`. |
| `MontantAffiche` (`MontantAffiche.tsx`) | `centimes`, `devise?`, `signe?: 'auto' \| 'toujours'`, `taille?: 'normal' \| 'lg' \| 'xl'`, `ton?: 'auto' \| 'neutre' \| 'bic'`. Négatif en `text-negatif` avec signe. |
| `Dialogue` (`Dialogue.tsx`) | `ouvert`, `onFermer`, `titre`, `description?`, `children`, `actions?`, `variante?: 'centre' \| 'feuille'`, `taille?: 'normal' \| 'large'`, `fermerAuClicExterieur?`. `<dialog>` natif, focus initial (`[data-autofocus]`, sinon 1er champ, sinon `[data-action-principale]`), Échap, focus rendu. Le contenu n'est monté que si `ouvert`. |
| `ConfirmerDialogue` | `ouvert`, `onFermer`, `titre`, `message`, `libelleConfirmer?`, `libelleAnnuler?`, `variante?: 'danger' \| 'principal'`, `justification?: { libelle, minimum, aide? }`, `onConfirmer(justification) => void \| Promise`. Erreur affichée dans le dialogue ; fermeture auto en cas de succès ; un double clic n'exécute `onConfirmer` qu'une fois (`useActionUnique`). |
| `DialogueQuitter` (`DialogueQuitter.tsx`) | `modifie`, `message?` — à placer dans les pages de saisie. |
| `FournisseurToasts` / `useToast()` (`Toasts.tsx`) | `toast.succes(msg, { action?, duree? })`, `toast.erreur(…)`, `toast.info(…)`, `toast.fermer(id)`. Déjà monté dans `main.tsx`. Conteneur en `popover="manual"` (couche supérieure) replacé au-dessus d'un dialogue modal ouvert ; le message est aussi annoncé dans la région `aria-live` interne du dialogue (le reste de la page y est inerte). |
| `ActionsRepliees` (`ActionsRepliees.tsx`) | `libelle` (nom accessible du bouton « ⋯ »), `children` (boutons). Divulgation (`aria-expanded`) : le panneau s'ouvre sous la ligne (parent en `flex-wrap`). Pour les lignes compactes sur mobile. |
| `EtatVide` (`Etats.tsx`) | `titre`, `message?`, `action?`, `icone?`. |
| `Squelette` | `lignes?`, `libelle?` (lu : « Chargement… »). |
| `Tableau<T>` (`Tableau.tsx`) | `colonnes: { cle, entete, rendu(ligne), alignement?, masquerSurMobile?, classe? }[]`, `lignes`, `cleLigne`, `legende` (caption), `legendeVisible?`, `vide?`, `lienLigne?` (1re colonne → lien), `titreCarte?`, `classeLigne?`, `ligneMobile?(ligne)` (rendu compact d'une ligne sur mobile à la place de la carte détaillée, ex. opérations du jour). Tableau ≥ 768 px, cartes en dessous. |
| `Pagination` (`Navigation.tsx`) | `total`, `offset`, `limite`, `onChange(offset)`, `libelleElements?`. |
| `Onglets<I>` | `onglets: { id, libelle, compteur? }[]`, `actif`, `onChange(id)`, `libelle`, `children` (panneau actif). Flèches, Début, Fin. |
| `EnTetePage` | `titre` (h1, met à jour `document.title`), `description?`, `actions?`, `retour?: { vers, libelle }`. **Chaque page commence par lui.** |
| `BarreFiltres` | `children` (champs), `nombreActifs`, `onReinitialiser()`, `libelle?`. Repliable sur mobile. |
| Icônes (`icones.tsx`) | `IconeAccueil, IconeJournee, IconePlus, IconeBalance, IconeMenu, IconeOperations, IconeDepot, IconeImport, IconeRecherche, IconeAudit, IconeCorbeille, IconeParametres, IconeFermer, IconeChevronGauche, IconeChevronDroite, IconeAlerte, IconeInfo, IconeValide, IconeFiltre, IconeTelecharger, IconeEnLigne, IconeHorsLigne` (props SVG + `taille`). Décoratives (`aria-hidden`). |

Hooks (`ui/hooks.ts`) :
- `useBrouillonFormulaire<T>(cle, valeurInitiale, { delaiMs? }) → { valeur, setValeur, restaure, restaureLe, modifie, effacer }` — `localStorage` (`compta-transfert:brouillon:<cle>`), valeurs JSON. Utilisez une clé distincte par formulaire (`'operation-nouvelle'`…). **Modification d'un enregistrement : la clé inclut la version** (`` `operation-${id}-v${version}` ``, `` `depot-${id}-v${version}` ``), figée au montage avec la version attendue ; afficher un bandeau « Brouillon restauré » (revue #7).
- `purgerBrouillons(prefixe, cleConservee)` — supprime les brouillons périmés d'un enregistrement (autres versions).
- `useAvertissementQuitter(modifie) → { navigationBloquee, confirmerNavigation, annulerNavigation }` (utilisé par `DialogueQuitter`).
- `useEnLigne(): boolean`.
- `useJourCourant(): Jour` — jour local courant, réactif (passe au lendemain à minuit et au retour sur l'onglet). Pour tout affichage « aujourd'hui » d'un écran qui reste ouvert.
- `useActionUnique() → { enCours, cle, executer(action, cle?) }` (`ui/actionUnique.ts`, revue K) — **toute action qui écrit** (formulaire, bouton) passe par `executer` : verrou synchrone (`ref`) posé avant tout `await`, levé à la fin (succès, erreur, renoncement) ; un second déclenchement pendant l'action ne fait rien (`undefined`). `enCours` désactive le bouton, `cle` indique quel bouton ou élément affiche le chargement. Ne pas poser l'état de chargement après un `await` (confirmation D-19 comprise).

Typographie : `typographie(texte)` (`domaine/texte.ts`) place les espaces insécables françaises (avant « : », « ; ? ! », dans « … », avant « € »). Elle est appliquée automatiquement aux chaînes passées à `EnTetePage` (description), `EtatVide`, aux aides et erreurs des champs, aux dialogues (description, message de confirmation) et aux toasts.

`pileDialogues.ts` : pile des `<dialog>` modaux ouverts (tenue par `Dialogue`), consultée par les toasts.

---

## 9. Coquille, routes et points d'extension

Routes (toutes chargées à la demande, dans la coquille) :

| Chemin | Fichier | Agent |
|---|---|---|
| `/` | `pages/TableauDeBord/index.tsx` | B |
| `/operations` | `pages/Operations/index.tsx` | B |
| `/operations/nouvelle` | `pages/Operations/Nouvelle.tsx` | B |
| `/operations/:id` | `pages/Operations/Detail.tsx` | B |
| `/journee`, `/journee/:jour` | `pages/Journee/index.tsx` (`useParams().jour` optionnel, `YYYY-MM-DD`) | C |
| `/balances` | `pages/Balances/index.tsx` | C |
| `/depots` | `pages/Depots/index.tsx` | E |
| `/depots/nouveau` | `pages/Depots/Nouveau.tsx` | E |
| `/depots/:id` | `pages/Depots/Detail.tsx` | E |
| `/imports` | `pages/Imports/index.tsx` | D |
| `/imports/profils` | `pages/Imports/Profils.tsx` | D |
| `/recherche` | `pages/Recherche/index.tsx` (paramètres d'URL libres, ex. `?q=`) | E |
| `/audit` | `pages/Audit/index.tsx` | E |
| `/corbeille` | `pages/Corbeille/index.tsx` | B |
| `/parametres` | `pages/Parametres/index.tsx` | F |
| `*` | `pages/Introuvable/index.tsx` (404) | socle |

- `chemins` (`src/chemins.ts`) : `chemins.operation(id)`, `chemins.journee(jour?)`, `chemins.depot(id)`, `chemins.nouvelleOperation`… — à utiliser pour tous les liens. Les filtres de liste peuvent être portés par l'URL (`useSearchParams`) ; le tableau de bord lie par exemple `/operations?statut=brouillon` (lien d'alerte) : la page Opérations devrait lire `statut`, `operateur`, `debut`, `fin`, `q` dans l'URL.
- Coquille (`coquille/Coquille.tsx`) : barre latérale PC (bouton « Nouvelle opération » + `N`), barre basse mobile (Accueil, Journée, **+ Saisie**, Balances, Plus → feuille avec les autres pages), en-tête (date du jour, état réseau), lien d'évitement « Aller au contenu », barre de progression pendant le chargement d'une page, `ScrollRestoration`. Le contenu est dans `<main id="contenu">` (largeur max 72 rem). Le bas des pages a déjà une marge pour la barre mobile.
- Raccourci **`N`** : ouvre `/operations/nouvelle` sauf si le focus est dans un champ ou si un dialogue est ouvert.
- Erreurs de rendu : `ErreurRoute` (message rassurant, recharger).
- `GardeVerrouillage` (`securite/`) entoure le routeur : **pas de hooks react-router dedans**. `InvitationMiseAJour` (`pwa/`) est montée à côté. `pwa.config.ts` contient la configuration `vite-plugin-pwa` (`registerType: 'prompt'`, `injectRegister: false`, `navigateFallback: 'index.html'`) ; en test, `virtual:pwa-register/react` est remplacé par `src/test/bouchons/pwa-register-react.ts`.
- CSP (`index.html`) : `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'`. Retirée uniquement par le serveur de dev (préambule React Refresh). Les styles posés par React via `style={{…}}` sont autorisés (CSSOM) ; n'injectez pas de balise `<style>` ni d'attribut `style` en chaîne.

---

## 10. Recettes

### Saisir une opération (formulaire)
```tsx
const brouillon = useBrouillonFormulaire('operation-nouvelle', { operateur: 'WU' as Operateur, type: 'ENVOI' as TypeOperation, montantCentimes: null as number | null, dateHeure: new Date().toISOString(), mtcn: '' });
const toast = useToast();
const naviguer = useNavigate();
const action = useActionUnique();               // verrou synchrone : un double clic n'écrit qu'une fois
const confirmationAnterieure = useConfirmationEcritureAnterieure();   // D-19 (monter confirmationAnterieure.dialogue)
const enregistrer = () => action.executer(async () => {
  const v = brouillon.valeur;
  if (v.montantCentimes === null) return;
  const saisie: SaisieOperation = { dateHeure: v.dateHeure, operateur: v.operateur, type: v.type, montantCentimes: v.montantCentimes, mtcn: v.mtcn };
  const doublons = await trouverDoublonsPotentiels(saisie);
  if (doublons.niveau === 'fort') { /* demander confirmation (ConfirmerDialogue) */ }
  if (!(await confirmationAnterieure.confirmer([jourLocal(saisie.dateHeure)]))) return;
  try {
    const op = await creerOperation(saisie);
    brouillon.effacer();
    toast.succes('Opération enregistrée', { action: { libelle: 'Voir', onClick: () => void naviguer(chemins.operation(op.id)) } });
  } catch (e) {
    toast.erreur(messageErreur(e));   // ex. « La journée du 30/11/2026 est clôturée : rouvrez-la… »
  }
});
// <Bouton type="submit" chargement={action.enCours}>Enregistrer</Bouton>
// … <ChampMontant libelle="Montant" taille="grand" valeurCentimes={…} onChange={…} /> … <DialogueQuitter modifie={brouillon.modifie} />
```

### Liste filtrée, paginée, exportable
```tsx
const [filtres, setFiltres] = useState<FiltresOperations>({});
const [offset, setOffset] = useState(0);
const page = useOperations(filtres, { offset, limite: 50 });
if (!page) return <Squelette />;
// <Tableau … lignes={page.elements} lienLigne={(o) => chemins.operation(o.id)} />
// <Pagination total={page.total} offset={offset} limite={50} onChange={setOffset} libelleElements="opérations" />
// Export de TOUTE la sélection (pas seulement la page) :
const tout = await listerOperations(filtres, { limite: Number.MAX_SAFE_INTEGER });
await exporterCsv({ colonnes: colonnesOperations, lignes: tout.elements, nomFichier: 'Opérations', objet: 'opérations filtrées', filtres });
```

### Action destructive
```tsx
<ConfirmerDialogue ouvert={ouvert} onFermer={() => setOuvert(false)} titre="Annuler cette opération ?"
  message="Elle restera visible mais ne comptera plus dans les balances."
  libelleConfirmer="Annuler l’opération" justification={{ libelle: 'Motif', minimum: LONGUEUR_MIN_MOTIF }}
  onConfirmer={async (motif) => { await annulerOperation(op.id, motif, { versionAttendue: op.version }); toast.succes('Opération annulée'); }} />
```

### Graphique de balance
```tsx
const journal = useJournalBalance();
const points = journal ? agregerParPeriode(journal, 'jour', { remplirTrous: true, ...periodePredefinie('30jours') }) : [];
// <Line dataKey={(p) => p.balanceFinParOperateurCentimes.WU / 100} stroke={COULEURS_OPERATEUR.WU.css} />  (division pour l'axe seulement)
```

---

## 11. Écarts et précisions par rapport à DECISIONS.md

1. **TypeScript 6.0** (au lieu de 7 ou 5.x) : typescript-eslint 8 exige `typescript < 6.1` ; 6.0.3 est la dernière version compatible.
2. **ESLint 10** avec `overrides` npm pour `eslint-plugin-jsx-a11y` (dont le `peerDependencies` s'arrête à ESLint 9, mais qui fonctionne) ; ESLint 9 est en fin de support.
3. **Routeur de données** (`createBrowserRouter` + `RouterProvider`) plutôt que `<BrowserRouter>` : même mode « navigateur », mais nécessaire à `useBlocker` (garde de sortie de formulaire).
4. `Operation.refNormalisee` ajouté (dérivé, indexé avec l'opérateur) pour la détection rapide des doublons forts ; `ImportLot.profilId` peut être `null` (mapping ponctuel) et porte `modifieLe/version` ; `Parametres.derniereSauvegardeLe` ajouté (alerte `sauvegarde_ancienne`) et `verrouillage` détaillé (`pin` haché, `tentativesEchouees`, `bloqueJusquA`).
5. Devise gérée = `deviseParDefaut` (EUR par défaut, donc conforme à D-05.2) : si l'épicerie change de devise par défaut, la balance suit.
6. Identifiants d'audit **chronologiques** (`<ISO>_<compteur>_<aléa>`) au lieu d'UUID v4, pour un ordre stable même à la milliseconde près.
7. Lots d'import : une entrée d'audit par action sur le lot (pas une par opération) ; chaque opération est reliée au lot par `importId`.
8. Purge d'une opération/d'un dépôt de la corbeille autorisée même si sa journée est clôturée (il ne comptait plus).
9. Alerte `journee_non_cloturee` regroupée en une seule alerte ; brouillons > 24 h regroupés en une alerte.
10. Les profils d'import n'ont pas de suppression logique (CRUD simple, prédéfinis protégés).

## 12. Vérifications et tests

```bash
npm run typecheck   # strict, 0 erreur attendue
npm run lint        # 0 erreur, 0 avertissement attendu
npm test            # Vitest
npm run build       # build + service worker
npm run e2e         # Playwright (build + preview sur :4173 ; projets « pc » 1280 px et « mobile » 390 px)
npm run verifier:serveur  # compile netlify/functions/api.mts en un fichier (bundle de la fonction)
npm run e2e:synchro # E2E de synchronisation (deux navigateurs, serveur local)
npm run verifier    # typecheck, lint, tests, verifier:serveur, build
```

- Tests à côté du code : `*.test.ts(x)`. Environnement jsdom par défaut ; pour les tests qui manipulent des `Blob` dans IndexedDB, ajoutez `// @vitest-environment node` en tête de fichier (le `Blob` de jsdom n'est pas clonable par fake-indexeddb).
- Base de test : `fake-indexeddb/auto` est chargé globalement ; isolez avec `beforeEach(async () => { await viderBase(); })`.
- Fabriques : `src/test/fabriques.ts` (`fabriquerOperation`, `fabriquerDepot`, `fabriquerJournee`, `parametres`).
- Fuseau des tests : `Europe/Paris` (fixé dans `vitest.config.ts`). Fausse date : `vi.useFakeTimers({ toFake: ['Date'] })` (n'immobilise pas Dexie).
- Composants avec liens : enveloppez dans `<MemoryRouter>` ; avec `useBlocker`/`DialogueQuitter`, utilisez `createMemoryRouter` + `RouterProvider`.
- E2E : `e2e/*.spec.ts`, `@playwright/test` **1.63.0 exactement** (navigateur préinstallé ; ne lancez jamais `playwright install`). La base IndexedDB est propre à chaque contexte de navigateur.
  - Importez `test`/`expect` depuis `e2e/fixtures.ts` : l'horloge démarre au **mardi 1er décembre 2026, 16 h 30 (Paris)** et s'écoule ensuite normalement (`page.clock.install`), pour que « aujourd'hui » et les données de démonstration soient identiques quelle que soit l'heure d'exécution ; `test.use({ maintenant: '…' })` pour une autre date (ex. passage de minuit).
  - Service worker **bloqué** par défaut (`playwright.config.ts`) ; `test.use({ serviceWorkers: 'allow' })` dans les specs qui le concernent (fumée, hors ligne).
  - Utilitaires dans `e2e/outils.ts` : `chargerDemo`, `saisirOperation`, `choisirOption` (radios habillées), `ligneVisible` / `lignesTableau` (tableau PC ou cartes mobile), `carte`, `confirmerDialogue`, `verifierBalances…`, `attendrePageChargee`.
  - Fichiers à joindre : transmettez un contenu (`{ name, mimeType, buffer }`) plutôt qu'un chemin — Chromium ignore silencieusement un chemin contenant des caractères accentués (cas des dossiers `test-results/` nommés d'après le titre du test).
- Synchronisation, tests :
  - **Serveur de test** `creerServeurDeTest()` (`src/test/serveurSynchro.ts`) : le **routeur réel** (`serveur/routeur.ts`) sur une base **PGlite** en mémoire (`serveur/test/basePglite.ts`), sans réseau ; `nouveauClient()` renvoie un client API avec son propre pot à cookies (un client = un appareil), `couperReseau(client, true)` simule la panne.
  - **Appareils simulés** `creerAppareils()` (`src/test/appareils.ts`) : plusieurs « appareils » sur l'unique base Dexie de test ; `activer('pc')` met de côté toutes les tables de l'appareil courant (état de synchro et Blobs compris) et charge celles de l'appareil demandé, ce qui permet de tester saisies hors ligne des deux côtés, conflits, suppressions, restaurations.
  - Les tests des fonctions serveur (`serveur/*.test.ts`) utilisent la même base PGlite ; les itérations PBKDF2 sont abaissées par injection (`iterations`, `iterationsMin`) dans les tests seulement.
  - E2E : `npm run e2e:synchro` (`playwright.synchro.config.ts`, `e2e/synchro.spec.ts`), séparé de `npm run e2e` ; le serveur est `scripts/serveur-local.ts` (dist/ + `/api/*`, port 4174).
- Performance (50 000 opérations) : `npm run perf` (`playwright.perf.config.ts`, `e2e/perf/`), hors de `npm run e2e`. Résultats et méthode : `docs/PERFORMANCE.md`.

## 13. Synchronisation multi-appareils chiffrée

Fonction facultative (D‑20) : tant qu'aucun compte n'est créé, rien de ce qui suit ne s'exécute. Conception : `docs/superpowers/specs/2026-12-02-synchro-neon-design.md`. Sécurité (clés, sessions, menaces) : [`SECURITE.md`](SECURITE.md) §7. Mise en ligne : [`DEPLOIEMENT.md`](DEPLOIEMENT.md) §8.

```
 Appareil (PWA)                                  Netlify (fonction api.mts)           Neon
 Dexie ─ outbox ─► moteur.ts ──chiffre──► client.ts ──HTTPS /api/*──► routeur.ts ──► compte, sessions,
 (copie locale)    ▲ conflits.ts            (cookie ct_session)        compte.ts        enregistrements,
                   │ planificateur.ts                                  synchro.ts       morceaux_pieces
                   └─ pull ◄───────── paquets chiffrés ◄──────────────────────────────  tentatives
```

### 13.1 Modules de l'appareil

| Module | Rôle |
|---|---|
| `src/domaine/synchro.ts` | Contrat partagé appareil/serveur, **pur** : `TABLES_SYNCHRO`, `TABLE_DE_ENTITE`, limites (`TAILLE_MAX_LOT` 4 Mo, `TAILLE_MAX_CONTENU`, `TAILLE_MORCEAU_PIECE` 1 Mo, `LIMITE_PULL` 500, `QUOTA_OCTETS` 512 Mo), `ITERATIONS_SYNCHRO` (600 000), `ENTETE_CSRF`, codes d'erreur de l'API, schémas Zod de toutes les requêtes et réponses, `normaliserCodeSecours` |
| `src/domaine/fusionSynchro.ts` | Règles de fusion **pures** : `choisirGagnant` (`modifieLe`, puis `version`, puis le distant), `fusionnerJournees` (union dédoublonnée des événements ; statut, montants figés et balances constatées suivent l'événement le plus récent), `CHAMPS_PARAMETRES_SYNCHRONISES` et leur extraction/application (jamais `nomPoste`, `verrouillage`, `derniereSauvegardeLe`) |
| `src/securite/clesSynchro.ts` | `deriverClesCompte` (PBKDF2 600 000 → HKDF : clé de connexion + clé d'emballage), clé de données aléatoire, `emballerCleDonnees` / `deballerCleDonnees`, `genererCodeSecours` |
| `src/securite/paquetSynchro.ts` | `chiffrerEnregistrement` / `dechiffrerEnregistrement` (JSON → gzip → AES-GCM, AAD `table/id`) et `chiffrerOctets` / `dechiffrerOctets` (morceaux de justificatifs) ; toute anomalie lève `ErreurDechiffrement` |
| `src/donnees/synchro/client.ts` | Client HTTP de l'API (`clientApi()`, `creerClientApi`) : en-tête anti-CSRF, cookies de même origine, validation Zod des réponses, **délai de 30 s par requête, lecture du corps comprise** ; `ErreurReseau` (hors ligne, délai) et `ErreurApi` (code, statut, `reessayerDansMs`) |
| `src/donnees/synchro/etat.ts` | État local (`synchro` : actif, génération, curseur, appareil, raccordement, dernière erreur, `compteCreeLe`, drapeau et identifiant de restauration), **clé de données brute** (`lireCleDonnees` importe et met en cache la clé AES-GCM), révisions serveur connues par enregistrement (`revisionsSynchro`) |
| `src/donnees/synchro/serialisation.ts` | Identifiant et lecture locale d'un enregistrement à envoyer, validation (schémas Zod existants) et **application d'un enregistrement reçu directement dans Dexie** (jamais par les repositories : aucune entrée d'outbox, donc pas d'écho, ni d'audit supplémentaire), remplissage de l'outbox pour un envoi complet |
| `src/donnees/synchro/conflits.ts` | `preparerDistant` (hors transaction : déchiffrement, validation, téléchargement du justificatif) et `integrerDistant` (dans la transaction du moteur : application directe ou résolution contre l'état local relu ; entrée d'audit `conflit_synchro` avec la version écartée) |
| `src/donnees/synchro/moteur.ts` | `synchroniser()` : un cycle **sous le verrou de synchronisation** (§13.4) = **propagation d'une restauration en attente**, puis **pull** (page par page, curseur écrit dans la transaction qui applique la page), puis **push** (lots d'au plus 4 Mo et 500 changements, un changement par enregistrement relu dans Dexie, jusqu'à 3 tours si un conflit renvoie la version locale) |
| `src/donnees/synchro/verrou.ts` | `sousVerrouSynchro(travail)` : exclusion des cycles et des réécritures en masse, dans l'onglet (file) et entre onglets (Web Locks exclusif attendu) ; `verrouSynchroLibre()` : sonde sans réservation |
| `src/donnees/synchro/pieces.ts` | Justificatifs : chiffrement puis découpage en morceaux de 1 Mo, envoi ; téléchargement, recollage, déchiffrement |
| `src/donnees/synchro/compte.ts` | Parcours du compte : `creerCompteSynchro` (code de secours rendu dès que le compte existe), `connecterAppareil`, `choisirRaccordement` (« Fusionner » / « Remplacer », sous le verrou), `deconnecterAppareil`, `changerMotDePasseSynchro`, `reinitialiserMotDePasse` (code de secours), `remettreCompteAZero`. Les parcours qui synchronisent confient le cycle au planificateur (`demanderSynchroApresCompte`) et renvoient sa promesse `synchro`, qui ne rejette jamais |
| `src/donnees/synchro/restauration.ts`, `propagationRestauration.ts` | Restauration d'une sauvegarde sur un appareil synchronisé : `verifierPrealableRestauration` (cycle complet réussi avant toute modification), drapeau persisté `restaurationAPropager` + `restaurationId` posé dans la **transaction unique** de la restauration locale, propagation rejouable au cycle suivant |
| `src/donnees/synchro/planificateur.ts` | Déclencheurs et exclusion : voir §13.4 |
| `src/donnees/synchro/hooks.ts` | `useSynchro()` : statut observable (`desactivee`, `raccordement`, `en_cours`, `a_jour`, `en_attente`, `hors_ligne`, `reconnexion`, `erreur`), progression (`recus`) et nombre d'**enregistrements distincts** en attente hors audit (`compterEnAttente`, clés de l'index `[entite+entiteId]`, plafonné à 1 000) pour `IndicateurSynchro` (en-tête) et `SectionSynchronisation` (Paramètres) |

L'état local `synchro` / `revisionsSynchro` n'est jamais sauvegardé ni synchronisé ; les instantanés et l'outbox sont propres à chaque appareil. Tables synchronisées : `operations`, `depots`, `piecesJointes`, `journees`, `importLots`, `profilsImport`, `audit` (ajout seul) et `parametres` (sous-ensemble).

### 13.2 Protocole

- **Réception** : `GET /api/synchro?depuis=<rev>&generation=<n>` → au plus 500 enregistrements `rev > depuis` **et au plus 4 Mo de contenu** (`OCTETS_MAX_PAGE_PULL`, cumul de `octet_length` en SQL, toujours au moins un enregistrement), ordonnés par `rev`, avec `curseur` et `termine` (faux si la page est coupée). Un enregistrement dont la révision est déjà connue (écho d'un envoi de l'appareil) est sauté. Un enregistrement illisible ou invalide est **ignoré et compté** (`ignores`), le reste est appliqué ; si une modification locale de cet enregistrement attend, la version serveur n'est **jamais écrasée** : la modification reste en attente et l'état porte `donnee_distante_invalide` (l'interface invite à mettre l'application à jour).
- **Envoi** : `POST /api/synchro` avec `{ generation, changements: [{ table, id, revBase, supprime, contenu }] }`, **un changement par enregistrement** (état actuel relu dans Dexie). Le serveur, sous **verrou consultatif** (les `rev` sont donc attribuées dans l'ordre et un pull ne saute jamais de révision), accepte si `revBase` est la `rev` courante (réponse `accepte` + nouvelle `rev`), sinon renvoie `conflit` avec la version serveur. Les entrées d'outbox envoyées (identifiant ≤ `idMax` relevé au début du push) sont supprimées ; une écriture faite pendant le cycle n'est jamais perdue.
- **Audit** : jamais en conflit, jamais modifié ni supprimé par le serveur (un doublon est « accepté » sans réécriture), même lors d'une restauration.
- **Génération** : numéro du compte, incrémenté par une restauration. Tout appel d'un appareil sur une génération périmée est refusé (`409 generation_perimee`) ; l'appareil passe en raccordement `generation` (choix Fusionner / Remplacer).
- **Restauration** : `POST /api/synchro/restauration` `{ generation, restaurationId }` supprime les enregistrements non audit et les morceaux, incrémente la génération, mémorise `restaurationId` (rejouer la même restauration répond sans rien refaire). L'appareil renvoie ensuite toutes ses données et son audit.
- **Justificatifs** : `PUT/GET /api/pieces/:id/:indice` (morceaux ≤ 1 Mo chiffrés) ; l'enregistrement `piecesJointes` porte les métadonnées et le nombre de morceaux ; un justificatif n'est jamais modifié, donc jamais retéléchargé s'il est déjà présent.
- **Espace** : `GET /api/synchro/espace` → octets utilisés et quota (512 Mo) ; alerte affichée à 80 %.

### 13.3 Raccordement d'un appareil

- Le **premier appareil** (celui qui crée le compte ; refusé tant qu'il contient la démonstration) remplit l'outbox pour un envoi complet (`remplirOutboxComplete`), active la synchro, puis **rend le code de secours** : l'envoi lui-même est confié au planificateur. Une fois le compte créé côté serveur, aucune erreur ne fait plus échouer le parcours (elle est notée ; si l'outbox n'a pas pu être remplie, `raccordement: 'premier'` fait choisir « Fusionner »).
- **Appareil suivant** : sans données locales, le téléchargement démarre ; avec des données, `raccordement: 'premier'` bloque tout cycle tant que l'utilisateur n'a pas choisi : **Fusionner** (union avec le compte ; refusé si l'appareil contient des données de démonstration) ou **Remplacer** (instantané « avant restauration » d'abord, tables métier vidées). Les **justificatifs ne sont jamais vidés** (les instantanés les excluent par conception). La réécriture se fait sous le verrou de synchronisation (§13.4).
- Création, connexion, raccordement et mot de passe réinitialisé confient la synchronisation au planificateur (`demanderSynchroApresCompte` : attend un cycle déjà en cours, puis en lance un ; une erreur autre que réseau est notée dans `derniereErreur`) : le dialogue se ferme aussitôt et la **barre de progression** du premier téléchargement s'affiche dans Paramètres › Synchronisation.
- **Reconnexion du même compte** (session expirée ou révoquée, même `creeLe`, clé présente) : simple nouvelle connexion, curseur, révisions et génération conservés. Un appareil **sans données** purge son outbox obsolète à la connexion, dans la transaction qui active la synchro (d'anciennes suppressions ne doivent pas effacer le compte).

### 13.4 Déclencheurs et exclusion (`planificateur.ts`)

- Démarrage ; retour au premier plan (`visibilitychange` visible, `focus`) ; retour en ligne (`online`) ; **3 s** après une écriture locale (`DELAI_ANTI_REBOND_MS`) ; **toutes les 5 min** tant que l'application est visible (`INTERVALLE_SYNCHRO_MS`) ; « Synchroniser maintenant ». Jamais d'interrogation toutes les minutes (veille de la base Neon).
- **Un seul cycle à la fois entre onglets** : `synchroniser()` prend lui-même le verrou de synchronisation (`verrou.ts`) : file de l'onglet, puis verrou Web Locks exclusif **attendu** (repli sur la seule file sans `navigator.locks`). Les **réécritures en masse** (activation du suivi, raccordement, déconnexion, restauration d'une sauvegarde) prennent le même verrou : elles ne s'intercalent jamais dans un cycle, d'aucun onglet. Le verrou n'est pas réentrant (ne jamais appeler `synchroniser()` sous lui) ; l'ordre d'acquisition est toujours le même, donc pas d'interblocage.
- Le planificateur ne détient jamais ce verrou : il garde son drapeau « un cycle à la fois » dans l'onglet ; un déclencheur automatique **sonde** le verrou (`verrouSynchroLibre`) et s'abstient pendant le cycle d'un autre onglet, une demande explicite (« Synchroniser maintenant », parcours du compte) attend son tour. Un déclencheur automatique arrivé pendant un cycle laisse **un seul cycle de rattrapage**. Pas de cycle hors ligne, ni tant qu'un raccordement est à choisir ; après une session expirée (`non_connecte`), seul « Synchroniser maintenant » réessaie.
- Les erreurs s'affichent sans jamais interrompre la saisie : aucune écriture n'attend le réseau.

### 13.5 Serveur

| Module | Rôle |
|---|---|
| `netlify/functions/api.mts` | Point d'entrée Netlify, `config.path = '/api/*'` : `/api/sante` répond sans base ; sinon `DATABASE_URL` → pool Neon, migrations (`migrerUneFois`), `traiterRequete`, fermeture du pool |
| `serveur/routeur.ts` | Table (méthode, motif) → gestionnaire ; **anti-CSRF** avant tout routage ; ré-émet le cookie quand la session a été prolongée ; toute erreur inattendue devient un `500` sans détail |
| `serveur/http.ts` | `ErreurHttp`, réponses JSON (`no-store`), lecture de corps **bornée au fil de l'eau** (`413`), cookie `ct_session`, contrôle `X-Compta-Transfert` + `Origin` (ou `Origin` absente / « null » avec `Sec-Fetch-Site: same-origin`) ; journal d'un `500` : nom, code SQLSTATE, message tronqué à 200 caractères, chaînes de connexion masquées (`resumeErreurInterne`) |
| `serveur/compte.ts` | Compte unique, sessions, appareils, changement de mot de passe, réinitialisation et remise à zéro par code de secours ; les échecs sont écrits avant que l'erreur ne soit levée (sinon l'annulation de la transaction les perdrait) |
| `serveur/sessions.ts`, `serveur/temporisation.ts` | Jeton de session haché, 90 jours glissants ; temporisation globale (`connexion`, `secours`) sous verrou consultatif, paliers de `src/securite/pin.ts` |
| `serveur/synchro.ts` | pull (page plafonnée à 500 enregistrements et `OCTETS_MAX_PAGE_PULL` = 4 Mo), push, restauration, espace, morceaux de justificatifs ; `VERROU_PUSH` commun au push, à la restauration et aux dépôts de morceaux |
| `serveur/crypto.ts` | Hachage PBKDF2-SHA-256 (WebCrypto, 100 000 itérations, sel de 16 octets), comparaison en temps constant, jeton aléatoire et son condensé |
| `serveur/base.ts`, `serveur/migrations.ts` | Interface `Base` (`requete`, `transaction`, `fermer`), pilote Neon (`@neondatabase/serverless`) ; migrations versionnées (1 : compte, sessions, enregistrements, morceaux, tentatives ; 2 : `derniere_restauration`) sous verrou consultatif |
| `serveur/test/basePglite.ts` | Pilote PGlite (Postgres en mémoire) pour les tests, le serveur local et les E2E |
| `scripts/serveur-local.ts` | `traiterRequete` + PGlite derrière un petit serveur HTTP (avec ou sans les fichiers de `dist/`) |

Routes : `GET /api/sante`, `GET|POST /api/compte`, `POST|DELETE /api/session`, `GET /api/appareils`, `DELETE /api/appareils/:id`, `POST /api/compte/mot-de-passe`, `POST /api/compte/secours`, `POST /api/compte/remise-a-zero`, `GET|POST /api/synchro`, `POST /api/synchro/restauration`, `GET /api/synchro/espace`, `PUT|GET /api/pieces/:id/:indice`.
