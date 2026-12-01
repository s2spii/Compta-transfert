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
  export/         CSV (D-10), PDF (jsPDF à la demande), colonnes standard, téléchargement
  ui/             Composants accessibles + hooks d'interface
  coquille/       Mise en page, navigation, écran d'erreur
  pages/          Un dossier par écran — export par défaut — chargé à la demande
  securite/       GardeVerrouillage (point d'extension PIN)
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
```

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
Énumérations (`as const`) et types : `OPERATEURS`/`Operateur` (`'WU'|'RIA'|'MG'`), `TYPES_OPERATION`/`TypeOperation` (`'ENVOI'|'RECEPTION'`), `STATUTS_OPERATION`/`StatutOperation` (`'brouillon'|'validee'|'annulee'`), `STATUTS_DEPOT` (`'valide'|'annule'`), `STATUTS_JOURNEE` (`'ouverte'|'cloturee'`), `STATUTS_IMPORT` (`'brouillon'|'valide'|'annule'`), `STATUTS_LIGNE_IMPORT`, `MODES_FRAIS` (`'aucun'|'frais'|'frais_moins_commission'`), `ACTIONS_AUDIT`, `ENTITES_AUDIT`, `ENTITES_SYNCHRO`, `ACTIONS_SYNCHRO`, `CHAMPS_IMPORT`/`ChampImport` (`dateHeure, date, heure, operateur, type, montant, devise, frais, commission, reference, mtcn, client, commentaire`), `ENCODAGES_IMPORT`, `SEPARATEURS_IMPORT`.

Interfaces (conformes à D-04) : `MetaEnregistrement`, `Operation`, `LigneRepartition`, `Depot`, `PieceJointe`, `Journee` (+ `EvenementJournee`), `ImportLot` (+ `RapportImport`, `LigneRapportImport`), `ProfilImport`, `AuditEntree`, `OutboxSynchro`, `Parametres` (+ `ParametresVerrouillage`, `PinVerrouillage`), `Instantane`.

Ajouts par rapport à D-04 (voir aussi §11) : `Operation.refNormalisee` (dérivé, indexé), `ImportLot.modifieLe/version`, `ImportLot.profilId: string | null`, `ProfilImport.description/predefini/creeLe/modifieLe`, `Parametres.derniereSauvegardeLe`, `Parametres.verrouillage` détaillé, `Instantane`.

### 5.2 `schemas.ts` (Zod 4, messages en français)
- Briques : `schemaIdentifiant`, `schemaDateHeure` (ISO avec ou sans décalage), `schemaJour`, `schemaCentimes`, `schemaCentimesPositifs`, `schemaCentimesPositifsOuNuls`, `schemaDevise`, `schemaOperateur`, `schemaTypeOperation`, `schemaCompteMasque`.
- Entités : `schemaOperation` (+ `schemaOperationBase` sans contrôle croisé), `schemaDepot` (+ `schemaDepotBase`), `schemaPieceJointe`, `schemaJournee`, `schemaImportLot`, `schemaRapportImport`, `schemaProfilImport`, `schemaAuditEntree`, `schemaOutboxSynchro`, `schemaParametres`, `schemaInstantane`. À utiliser pour valider une **restauration** ou un fichier JSON.
- Saisies : `schemaSaisieOperation` → `type SaisieOperation` ; `schemaSaisieDepot` (+ `schemaSaisieDepotChamps` pour `.partial()`) → `type SaisieDepot`.
- `TAILLE_MAX_PIECE_JOINTE_OCTETS` (10 Mo), `LONGUEUR_MAX` (`reference` 100, `client` 200, `commentaire` 2000, `motif` 500, `court` 100), `estTypeMimeAutorise(type)`, `messagesErreurZod(erreur): string[]`.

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
- `recapJournee(jour, ops, depots, journee | undefined, p) → RecapJournee` :
  `{ jour, statut, parOperateur: Record<Operateur, RecapOperateurJournee>, global: RecapOperateurJournee, nombreOperations, nombreValidees, nombreBrouillons, nombreAnnulees, nombreDevisesNonGerees, aDesEcarts }` avec
  `RecapOperateurJournee = { ouvertureCentimes, envois: { nombre, totalCentimes, fraisCentimes, commissionCentimes, impactBalanceCentimes }, receptions: { nombre, totalCentimes }, depots: { nombre, totalCentimes }, clotureCalculeeCentimes, constateeCentimes: number | null, ecartCentimes: number | null, ecartHorsTolerance }`.
  Clôture calculée = ouverture + `envois.impactBalanceCentimes` − réceptions − dépôts (si D-05.6). `global.constateeCentimes` n'est renseignée que si les 3 opérateurs ont une constatée ; `global.ecartCentimes` = somme des écarts disponibles. Passez **toutes** les opérations (le récap compte aussi brouillons et annulées du jour).
- `comparerRecaps(courant, reference)` et `comparerJournees(jour, ops, depots, journees, p) → { veille, semainePrecedente, moisPrecedent }`, chaque comparaison = `{ jour, jourReference, parOperateur, global }` d'indicateurs `Delta { courant, reference, difference, variationPourcent | null }` (`envoisNombre`, `envoisTotal`, `receptionsNombre`, `receptionsTotal`, `depotsTotal`, `clotureCalculee`).
- `comparerDepotsAttendus(periode, ops, depots, p) → { debut, fin, parOperateur: { attenduCentimes, deposeCentimes, ecartCentimes }, global, nombreDepots }` (écart = déposé − attendu ; fonctionne même si les dépôts ne réduisent pas la balance).

### 5.11 `alertes.ts` (D-07)
`detecterAlertes({ maintenant, parametres, operations, depots, journees, lotsImport }) → Alerte[]`, triées critique → attention → info.
`Alerte = { id (stable « type:clé »), niveau: 'critique'|'attention'|'info', type, message, lien?, entiteIds? }`. Types : `ecart_rapprochement` (critique, par journée), `doublon_potentiel` (fort = critique, probable = attention, par paire), `operation_incoherente` (par opération, raisons regroupées ; brouillons > 24 h regroupés en une alerte `operation_incoherente:brouillons`), `solde_negatif` (par opérateur), `import_erreurs` (par lot), `journee_non_cloturee` (une alerte regroupant les jours, lien vers le plus ancien), `sauvegarde_ancienne`. `LIBELLES_TYPE_ALERTE`, `NIVEAUX_ALERTE`, `TYPES_ALERTE`.

---

## 6. API des données (`src/donnees/`)

### 6.1 `db.ts`
`db` (instance Dexie typée), `creerBase(nom)`, `NOM_BASE`, `SCHEMA_V1`, `TABLES` (`operations, depots, piecesJointes, journees, importLots, profilsImport, audit, outbox, parametres, instantanes`), `viderBase()`.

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
| `preparerPieceJointe(fichier, nom?)`, `ajouterPieceJointe(fichier, nom?)`, `obtenirPieceJointe(id)`, `supprimerPieceJointe(id)`, `TYPES_PIECE_JOINTE_ACCEPTES` (`'image/*,application/pdf'`), `TAILLE_MAX_PIECE_JOINTE_OCTETS` | Image ou PDF, ≤ 10 Mo. Affichage : `URL.createObjectURL(pj.contenu)` (+ `revokeObjectURL`). La CSP autorise `blob:` pour les images ; pour un PDF, proposer « Ouvrir » (nouvel onglet) ou « Télécharger », **pas d'iframe**. |

### 6.6 `journees.ts`
| Fonction | Contrat |
|---|---|
| `obtenirJournee(jour)` | Journée enregistrée ou journée ouverte **virtuelle** (version 0, non écrite : sûr dans `useLiveQuery`). Les écritures la créent à la volée. |
| `listerJournees({ debut?, fin? }?)` | Journées enregistrées triées. |
| `saisirConstatee(jour, { WU?: number \| null, … }, commentaire?)` | Fusionne les constatées (`null` retire). Interdit si clôturée. Historique + audit. |
| `cloturerJournee(jour, commentaire?)` | Refuse le futur et la double clôture. |
| `rouvrirJournee(jour, justification)` | justification ≥ `LONGUEUR_MIN_JUSTIFICATION` (10), tracée dans l'historique et l'audit. |
| `estJourneeCloturee(jour)`, `joursClotures(jours): Set<Jour>` | Pré-contrôles (ex. import : marquer en erreur les lignes de jours clôturés). |
| `verifierJoursModifiables(jours)` | Verrou utilisé dans les transactions des repositories. |

**Verrou** : toute création/modification/annulation/suppression/restauration d'opération ou de dépôt daté d'un jour clôturé — y compris un déplacement vers ou depuis ce jour — lève `ErreurJourneeCloturee`, tout comme la validation/annulation d'un lot d'import qui touche ce jour.

### 6.7 `audit.ts`
`journaliser({ action, entite, entiteId?, resume, avant?, apres? })` (événement libre, sa propre transaction), `journaliserExport({ format: 'csv'|'pdf'|'json'|'zip', objet, nombreLignes, filtres? })`, `listerAudit(filtres?, pagination?)` (du plus récent au plus ancien ; `FiltresAudit = { debut?, fin?, actions?, entites?, entiteId?, texte?, poste? }` ; `poste` : contient, sans accents ni casse, appliqué par la requête comme les autres filtres), `historiqueEntite(entite, entiteId)` (chronologique). Aucune fonction de modification ou de suppression : le journal est append-only.

### 6.8 `parametres.ts`
`lireParametres()` (complétés par les défauts), `mettreAJourParametres(modifs, { action?, resume? })` (validation Zod complète, audit avec le hachage du PIN masqué, outbox, version+1), `parametresPourAudit(p)`.

### 6.9 `importLots.ts` et `profilsImport.ts`
- `creerOperationsEnLot({ nomFichier, tailleOctets, empreinteFichier, profilId, rapport }, saisies: SaisieOperation[]) → { lot, operations }` : lot `brouillon` + opérations forcées en `brouillon` avec `importId` (et `ligneImport` fourni), **une transaction**, échec total si un jour est clôturé. Une entrée d'audit `import` pour le lot (pas une par ligne).
- `validerLot(lotId) → { lot, nombreOperations }` : brouillons non supprimés → validées ; lot `valide`. Seul un lot brouillon.
- `annulerLot(lotId, motif?) → { lot, nombreOperations }` : toutes les opérations non supprimées du lot → corbeille ; lot `annule` (depuis brouillon ou validé).
- `obtenirLot(id)`, `listerLots()` (récent d'abord), `trouverLotsParEmpreinte(sha256)` (détection de réimport).
- Profils : `creerProfil(donnees, { id? })` (id fixe pour les prédéfinis), `modifierProfil(id, modifs)`, `supprimerProfil(id)` (refusé si `predefini`), `obtenirProfil(id)`, `listerProfils()` (tri alphabétique), `type DonneesProfil`.

### 6.10 `demo.ts`
`chargerDonneesDemo({ maintenant? }) → { operations, depots, journeesCloturees }` : ~30 jours réalistes (≈ 350 opérations) sur les 3 opérateurs, dépôts lundi/mercredi/vendredi, journées passées clôturées sauf la veille, **un écart** (J-6, WU −20 €), **un doublon fort** (même MTCN, J-4), un brouillon du jour. Journal d'audit rempli comme si l'application avait servi : une création par opération et par dépôt, « balances constatées » et « clôture » par journée clôturée (datées de l'événement), plus une entrée « Chargement des données de démonstration ». Déterministe. Lève `ErreurDonneesExistantes` si des opérations existent. À proposer quand `useNombreOperations() === 0`.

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

---

## 7. API d'export (`src/export/`)

- `ColonneExport<T> = { entete; type?: 'texte' | 'montant' | 'dateHeure' | 'jour' | 'nombre'; valeur: (ligne: T) => string | number | null | undefined; alignement? }` — **la même définition sert au CSV et au PDF**. Les montants sont donnés en centimes.
- `csv.ts` : `genererCsv(colonnes, lignes, { bom? })`, `genererBlobCsv(colonnes, lignes)`, `formaterCellule(valeur, type, 'csv' | 'pdf')`, `protegerFormule(texte)`, `texteCompatiblePdf(texte)`, `BOM`, `SEPARATEUR_CSV`, `FIN_DE_LIGNE_CSV`. Format D-10 : `;`, UTF-8 avec BOM, CRLF, « 1234,56 », « 01/12/2026 14:05 », injection de formules neutralisée (préfixe `'`) sauf montants.
- `pdf.ts` : `genererPdfTableau({ titre, sousTitre?, colonnes, lignes, totaux?: (string | null)[], orientation?: 'portrait' | 'paysage', piedDePage? }): Promise<Blob>` — A4, en-tête bleu, lignes alternées, « Page n / N », jsPDF chargé à la demande.
- `colonnes.ts` : `colonnesOperations` (15 colonnes), `colonnesOperationsPdf` (8 colonnes, portrait), `colonnesDepots` (avec parts WU/RIA/MG), `colonnesJournalBalance`, `colonnesRecapJournee` + `lignesRecapJournee(recap)` (une ligne par opérateur + « Total »).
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
| `ChampMontant` (`ChampMontant.tsx`) | `libelle`, `valeurCentimes: number \| null`, `onChange(centimes \| null)`, `aide?`, `erreur?`, `obligatoire?`, `autoriserNegatif?`, `symbole?` (« € »), `taille?: 'normal' \| 'grand'`. Pavé numérique mobile, reformatage à la sortie, erreur de format affichée après sortie du champ. `texteSaisieMontant(c)`. |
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
| `ConfirmerDialogue` | `ouvert`, `onFermer`, `titre`, `message`, `libelleConfirmer?`, `libelleAnnuler?`, `variante?: 'danger' \| 'principal'`, `justification?: { libelle, minimum, aide? }`, `onConfirmer(justification) => void \| Promise`. Erreur affichée dans le dialogue ; fermeture auto en cas de succès. |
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
- `useBrouillonFormulaire<T>(cle, valeurInitiale, { delaiMs? }) → { valeur, setValeur, restaure, restaureLe, modifie, effacer }` — `localStorage` (`compta-transfert:brouillon:<cle>`), valeurs JSON. Utilisez une clé distincte par formulaire (`'operation-nouvelle'`, `` `operation-${id}` ``…).
- `useAvertissementQuitter(modifie) → { navigationBloquee, confirmerNavigation, annulerNavigation }` (utilisé par `DialogueQuitter`).
- `useEnLigne(): boolean`.
- `useJourCourant(): Jour` — jour local courant, réactif (passe au lendemain à minuit et au retour sur l'onglet). Pour tout affichage « aujourd'hui » d'un écran qui reste ouvert.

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
async function enregistrer() {
  const v = brouillon.valeur;
  if (v.montantCentimes === null) return;
  const saisie: SaisieOperation = { dateHeure: v.dateHeure, operateur: v.operateur, type: v.type, montantCentimes: v.montantCentimes, mtcn: v.mtcn };
  const doublons = await trouverDoublonsPotentiels(saisie);
  if (doublons.niveau === 'fort') { /* demander confirmation (ConfirmerDialogue) */ }
  try {
    const op = await creerOperation(saisie);
    brouillon.effacer();
    toast.succes('Opération enregistrée', { action: { libelle: 'Voir', onClick: () => void naviguer(chemins.operation(op.id)) } });
  } catch (e) {
    toast.erreur(messageErreur(e));   // ex. « La journée du 30/11/2026 est clôturée : rouvrez-la… »
  }
}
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
npm run verifier    # les quatre premières d'un coup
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
- Performance (50 000 opérations) : `npm run perf` (`playwright.perf.config.ts`, `e2e/perf/`), hors de `npm run e2e`. Résultats et méthode : `docs/PERFORMANCE.md`.
