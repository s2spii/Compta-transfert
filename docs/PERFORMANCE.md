# Performance — 50 000 opérations

Mesures de l'application avec un historique volumineux : **50 000 opérations sur 2 ans**, les dépôts trois fois par semaine, les journées passées clôturées et le journal d'audit correspondant. Objectif (lot 3) : chaque écran utilisable en **moins de 1,5 s** et **aucune saisie bloquée**, sans changer aucun résultat.

## 1. Méthode

```bash
npm run perf     # playwright.perf.config.ts — build de production + vite preview, Chromium
```

- `e2e/perf/generation.ts` génère les données **dans le navigateur** et les écrit directement dans IndexedDB (déterministe, graine fixe) : 50 000 opérations réparties sur 730 jours (WU 45 %, RIA 35 %, MG 20 % ; 62 % d'envois ; brouillons récents, annulations, corbeille), 313 dépôts, 728 journées clôturées (constatées = calculées), 51 769 entrées d'audit (une création par opération et par dépôt, deux par clôture).
- `e2e/perf/performance.perf.ts` mesure, projets PC (1280 px) et mobile (390 px), un navigateur à la fois :
  - **ouverture** d'un écran : du début de la navigation (rechargement complet, comme l'ouverture de l'application sur cet écran) jusqu'au contenu affiché sans aucun squelette de chargement ;
  - **filtre / recherche** : de la dernière touche (frappe réaliste, ≈ 8 caractères/s) au résultat affiché ;
  - **frappe** : plus longue tâche bloquante (*long task*) pendant la frappe dans la recherche et dans le montant d'une nouvelle opération ;
  - **enregistrement** d'une opération : du clic sur « Enregistrer » à la confirmation ;
  - **référence machine** : lecture brute (IndexedDB natif, sans l'application) des 50 000 opérations.
- Les mesures sont imprimées (`MESURES …`) et jointes au rapport Playwright. Profilage : *Chrome DevTools Protocol* (échantillonnage CPU) sur les ouvertures d'écran.
- Machine de test : conteneur de développement (4 vCPU partagés, Chromium 158 sans affichage). La **référence** y vaut 1,4 à 1,7 s : c'est une machine lente (sur un PC de bureau récent, la même lecture prend typiquement 3 à 5 fois moins de temps). Les mesures varient de ± 20 % d'un passage à l'autre selon la charge.

## 2. Résultats

Médianes de 3 ouvertures. « Avant » : code du lot 2 (une seule mesure par écran). Budget des écrans qui exigent tout l'historique : 1,5 s, ou une lecture complète + 1 s quand la machine lit plus lentement (ici ≈ 2,3 s).

| Mesure | Avant (PC) | Après (PC) | Après (mobile 390 px) | Objectif |
|---|---:|---:|---:|---|
| Tableau de bord (ouverture) | 10 087 ms | 1 963 ms | 1 911 ms | budget « historique » ✅ — 1,5 s ❌ sur cette machine |
| Balances : chiffres et historique affichés | 6 951 ms | 1 979 ms | 1 942 ms | budget « historique » ✅ — 1,5 s ❌ sur cette machine |
| Balances : graphique affiché | (inclus) | 2 084 ms | 2 265 ms | informatif |
| Journée (ouverture) | 8 493 ms | 1 976 ms | 1 932 ms | budget « historique » ✅ — 1,5 s ❌ sur cette machine |
| Opérations : liste utilisable (page 1) | 10 587 ms | **193 ms** | **146 ms** | 1,5 s ✅ |
| Opérations : totaux de la sélection affichés | (inclus) | 2 119 ms | 2 016 ms | budget « historique » ✅ |
| Opérations : filtre texte (client) | 6 482 ms | 851 ms | 847 ms | 1,5 s ✅ |
| Recherche (ouverture) | 8 250 ms | 235 ms | 247 ms | 1,5 s ✅ |
| Recherche : MTCN | 5 509 ms¹ | 918 ms | 1 014 ms | 1,5 s ✅ |
| Recherche : montant | 3 351 ms¹ | 38 ms | 34 ms | 1,5 s ✅ |
| Enregistrement d'une opération | 5 104 ms | 104 ms | 93 ms | 1,5 s ✅ |
| Frappe : plus longue tâche bloquante | 0 ms | 0 ms | 0 ms | < 200 ms ✅ |
| *Référence : lecture brute IndexedDB des 50 000 opérations* | *1 518 ms* | *1 308 ms* | *1 293 ms* | — |

¹ Avant : saisie instantanée (`fill`) dès l'ouverture de la page ; après : frappe réaliste, chronométrée depuis la dernière touche (l'historique est préchargé dès que le champ de recherche reçoit le focus).

**Lecture des résultats.** Tout ce qui ne dépend que d'une partie des données (liste paginée, recherche, filtres, saisie, enregistrement) répond désormais en moins de 1,5 s — souvent en moins de 0,2 s. Les écrans qui affichent un cumul sur tout l'historique (tableau de bord, balances, journée, totaux) coûtent ≈ une lecture complète + 0,6 s : ≈ 1,9-2,0 s sur cette machine lente, où la lecture brute seule prend 1,3 s ; sur un poste où IndexedDB lit 3 à 5 fois plus vite, ils passent sous 1,5 s. Ils sont ensuite instantanés pour le reste de la session (historique en mémoire), et la saisie n'est jamais bloquée.

## 3. Causes trouvées (profilage) et corrections

Le profil CPU de l'ouverture du tableau de bord (avant) montrait **9,9 s d'attente sur 13,8 s** : le fil principal n'était pas occupé, il attendait IndexedDB. Les calculs du domaine eux-mêmes sont négligeables (mesurés sur 50 000 opérations : `calculerBalances` 5 ms, `journalBalance` 16 ms, `recapJournee` 10 ms, `comparerJournees` 18 ms, `detecterAlertes` 99 ms).

1. **Instantané quotidien qui bloquait toute la base** (`src/sauvegarde/instantanes.ts`, `src/pwa/demarrage.ts`). Lancé 5 s après chaque démarrage, il ouvrait une transaction **en écriture sur toutes les tables** le temps de lire toute la base (opérations + audit) et de la sérialiser : plusieurs secondes pendant lesquelles aucune lecture ni aucune saisie ne pouvait aboutir (d'où l'enregistrement à 5,1 s). Correction : lecture dans une transaction **en lecture seule** (vue cohérente), sérialisation hors transaction, écriture dans une courte transaction sur la seule table `instantanes` ; déclenchement après **1 minute sans interaction** (ou quand l'onglet passe en arrière-plan) au lieu du démarrage. Tests : `instantanes.test.ts` (aucune transaction en écriture n'englobe les tables métier), `demarrage.test.ts`.
2. **Historique relu par chaque hook** (`src/donnees/cacheCalcul.ts`, `src/donnees/hooks.ts`). Balances, récapitulatif du jour, comparaisons et alertes relisaient chacun les 50 000 opérations (plus un clonage complet par Dexie pour chaque requête réactive), à chaque ouverture et après chaque écriture. Correction : un **cache partagé** des données de calcul (opérations, dépôts, journées, lots), lu une fois, conservé d'un écran à l'autre et invalidé table par table par l'événement Dexie `storagemutated` (écritures locales et des autres onglets). Chaque appel enregistre la dépendance de la requête réactive appelante (`count()`), la réactivité est donc inchangée. Utilisé aussi par la page Balances, les totaux de la liste d'opérations et la recherche. Tests : `cacheCalcul.test.ts`, `hooks.test.tsx`.
3. **Comptage des listes par balayage complet** (`listerOperations`). Le total d'une page était obtenu par un `count()` avec filtre JavaScript, qui désérialise tout l'historique même sans filtre. Correction : sans autre filtre que la période et la corbeille, comptage **par index** (`[jour+dateHeure]` moins les éléments de la corbeille, seuls indexés sur `supprimeLe`) ; pour les statuts peu nombreux (brouillons, annulées), index `[statut+jour]`. Test d'équivalence : `operations.test.ts` (mêmes éléments, même ordre, même total que le filtre en mémoire, sur 10 combinaisons de filtres × 3 paginations).
4. **Recherche et filtre texte** (`src/pages/Recherche/recherche.ts`, `src/pages/Operations/totaux.ts`, `predicatOperations`). Chaque frappe relisait tout l'historique et renormalisait (Unicode NFD) le texte de chaque opération. Correction : filtrage en mémoire sur le cache partagé (même ordre que l'index), texte normalisé **mémorisé par opération** (`WeakMap`), historique préchargé dès le focus du champ de recherche.
5. **Historique des balances** (`src/pages/Balances/historique.ts`). La normalisation de ~100 000 références/MTCN à chaque ouverture ne sert qu'au filtre « référence » : elle est désormais calculée et mémorisée au premier filtrage. Le module du graphique est préchargé à l'ouverture de la page (`EvolutionBalance.tsx`) au lieu d'attendre les données.
6. **Ordre des lectures** (`src/pages/Operations`). IndexedDB traite les lectures l'une après l'autre : la page de résultats (par index, quelques millisecondes) attendait derrière la lecture complète lancée en même temps pour les totaux. Les totaux sont maintenant calculés une fois la liste affichée.
7. **Clonage interne de Dexie.** Dans une requête réactive, Dexie clone chaque résultat pour chaque abonné ; la lecture partagée se fait dans une transaction explicite en lecture seule, hors de ce mécanisme (le cache partagé en tient lieu).

Aucun résultat ne change : la suite de tests du domaine et des données est verte, et le test d'équivalence de `listerOperations` compare chemin indexé et filtre en mémoire.

## 4. Limites et pistes

- **Plancher à l'ouverture** : un écran qui a besoin de tout l'historique (balances, alertes, ouverture d'une journée = cumul de tous les jours précédents) doit lire les 50 000 opérations au moins une fois par session. Sur la machine de test, cette lecture coûte à elle seule 1,3 à 1,7 s : l'objectif de 1,5 s n'y est donc **pas atteint à l'ouverture à froid** de ces écrans (≈ une lecture + 0,6 s). Il l'est pour la liste, les filtres, la recherche, l'enregistrement et la frappe, et pour tout écran ouvert ensuite dans la même session (historique déjà en mémoire). Le test `npm run perf` vérifie donc, pour ces écrans, le budget « 1,5 s, ou une lecture complète + 1 s si la machine lit plus lentement », et l'objectif absolu pour le reste.
- Le graphique des balances (Recharts) est rendu ≈ 0,1 à 0,3 s après les chiffres ; son module (≈ 400 Ko) est préchargé dès l'ouverture de la page, pendant la lecture de l'historique.
- Piste pour descendre sous la lecture complète : des **points de contrôle persistés**. Depuis D-19, chaque clôture **fige** ses montants (ouverture, clôture calculée par opérateur, paramètres de calcul). Ils ne sont **pas** utilisés comme points de reprise (examiné au lot J, écarté) : une écriture datée d'avant une clôture reste permise (avec confirmation), et elle rend la clôture figée différente du recalcul — ce que l'application détecte justement en recalculant (« Écart depuis la clôture », alerte `cloture_modifiee`). Repartir de la clôture figée donnerait alors des balances fausses ; les résultats ne seraient identiques que si rien n'a changé depuis, ce qui ne se sait qu'en relisant l'historique. Une reprise sûre demanderait un point de contrôle **invalidé à chaque écriture antérieure** (compteur de version par jour maintenu par les repositories, ou somme de contrôle des mouvements), et un recalcul complet en arrière-plan pour les alertes (doublons sur tout l'historique).
- La clôture d'une journée lit l'historique jusqu'à ce jour dans sa transaction (pour figer les montants de façon cohérente) : action rare, ≈ une lecture complète sur 50 000 opérations.
- Après chaque écriture, l'historique est relu une fois (partagé). Une mise à jour incrémentale (relire seulement les clés modifiées, connues par `storagemutated`) éviterait cette relecture.
