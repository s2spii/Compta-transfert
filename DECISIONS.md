# DECISIONS.md — Journal des décisions techniques

Ce document consigne les choix structurants de l'application **Compta‑Transfert** (suivi des transferts Western Union, RIA, MoneyGram en épicerie). Chaque décision indique son statut et peut être révisée : toute modification doit être datée et justifiée ici.

Légende des statuts : ✅ adoptée · 🔁 valeur par défaut modifiable dans *Paramètres* · ⏳ à confirmer avec l'utilisateur.

---

## D‑00 — Recherche de skills (`find-skills`)

- **Date** : 2026‑12‑01
- `npx skills find …` a été lancé pour : `pwa offline`, `dexie indexeddb`, `csv import`, `vite react typescript`, `tailwind`, `vitest`, `playwright`. **Aucun résultat** : l'API de recherche `skills.sh` est bloquée par le proxy réseau de l'environnement (HTTP 403), la recherche par mot‑clé est donc indisponible.
- Contournement : les dépôts GitHub de référence cités par le skill (`vercel-labs/agent-skills`, `anthropics/skills`) restent accessibles via `npx skills add <dépôt> --list`. Skills **installés dans le projet** (`.claude/skills/`, verrouillés dans `skills-lock.json`) après revue de leur contenu :
  | Skill | Source | Usage |
  |---|---|---|
  | `vercel-react-best-practices` | vercel-labs/agent-skills | Règles de performance React (re‑rendus, bundle, dérivations) |
  | `web-design-guidelines` | vercel-labs/agent-skills | Audit UI / accessibilité / UX |
  | `webapp-testing` | anthropics/skills | Pilotage Playwright, captures, logs navigateur |
- Skills déjà disponibles dans l'environnement et utilisés par domaine : `frontend-design` (direction visuelle), `dataviz` (graphiques), `fullstack-dev-skills:typescript-pro`, `react-expert`, `playwright-expert`, `test-master`, `secure-code-guardian`, `superpowers:test-driven-development`.
- **Domaines sans skill dédié trouvé** : PWA/Service Worker, Dexie/IndexedDB, import CSV, chiffrement WebCrypto. Décision : implémentation selon les bonnes pratiques documentées (Workbox via `vite-plugin-pwa`, Dexie 4 + `useLiveQuery`, PapaParse, WebCrypto PBKDF2/AES‑GCM).

## D‑01 — Stack ✅

| Besoin | Choix | Raison |
|---|---|---|
| Build / dev | **Vite** + **React** + **TypeScript** (strict) | SPA légère, pas de SSR utile pour une app offline‑first |
| Styles | **Tailwind CSS v4** (`@tailwindcss/vite`) | Rapidité, cohérence, responsive |
| Routage | **react-router** (mode navigateur, fallback `index.html` côté SW) | Standard, URLs partageables |
| Stockage | **IndexedDB via Dexie 4** + `dexie-react-hooks` (`useLiveQuery`) | Local‑first, réactif, transactions |
| Validation | **Zod** | Schémas partagés UI / import / restauration |
| Graphiques | **Recharts** | Simple, responsive |
| CSV | **PapaParse** + couche maison (encodage, mapping, règles) | Parseur éprouvé, streaming, détection séparateur |
| PDF | **jsPDF** + **jspdf-autotable** | Génération 100 % locale |
| Sauvegarde ZIP | **JSZip** | Inclut les pièces jointes |
| PWA | **vite-plugin-pwa** (Workbox, `registerType: 'prompt'`) | Manifest + SW + précache |
| Tests | **Vitest** + Testing Library + `fake-indexeddb` ; **Playwright** (version alignée sur le Chromium préinstallé) + `@axe-core/playwright` | Unitaires, intégration, E2E, accessibilité |

Pas de backend au premier lancement. Versions exactes : voir `package.json` (le sous‑agent socle choisit des versions mutuellement compatibles ; en cas d'incompatibilité TypeScript 7 / outillage, repli sur TypeScript 5.x).

## D‑02 — Architecture en couches ✅

```
src/
  domaine/        Cœur métier PUR (aucun import React/Dexie) : types, schémas Zod,
                  montants, dates, calculs de balance, journée, alertes, doublons.
  donnees/        Persistance Dexie : schéma, dépôts (repositories), audit, outbox de synchro,
                  sauvegarde/restauration. Seule couche qui touche IndexedDB.
  import-csv/     Lecture (encodage, séparateur), profils, mapping, règles de validation,
                  moteur d'import. Indépendant de l'UI.
  export/         Export CSV / PDF génériques.
  securite/       PIN, chiffrement des sauvegardes.
  ui/             Composants réutilisables (boutons, champs, dialogues, tableaux…).
  pages/          Écrans (un dossier par écran).
  pwa/            Enregistrement du SW, invite de mise à jour, persistance du stockage.
```

Règle : `pages → ui/donnees/domaine`, `donnees → domaine`, `domaine → rien`. Cette séparation permet d'ajouter plus tard un backend (synchro, auth, cloud) en remplaçant/complétant `donnees/` sans toucher au cœur métier.

## D‑03 — Montants en centimes entiers ✅

- Tous les montants sont stockés en **centimes (entiers)** : champs suffixés `…Centimes`. Aucun flottant n'est utilisé pour les calculs.
- Conversion saisie → centimes via `parserMontant("1 234,56")` (accepte `,` ou `.` décimal, espaces/espaces insécables comme séparateurs de milliers, symbole €). Arrondi au centime le plus proche (demi vers le haut) uniquement à la conversion. Précisions D‑17 : « 0.500 » = 0,50 € ; « (12) » = −12 ; « (-12) » refusé ; à l'import, séparateur décimal déduit par colonne.
- Affichage via `Intl.NumberFormat('fr-FR', { style: 'currency', currency })`.

## D‑04 — Modèle de données ✅

Tous les enregistrements métier partagent des **métadonnées de synchronisation** :

```ts
interface MetaEnregistrement {
  id: string;            // UUID v4 (crypto.randomUUID)
  creeLe: string;        // ISO 8601
  modifieLe: string;     // ISO 8601
  creePar: string;       // nom du poste / utilisateur (Paramètres)
  modifiePar: string;
  version: number;       // incrémentée à chaque écriture (synchro future, détection de conflits)
  supprimeLe: string | null; // suppression logique (corbeille)
  supprimePar: string | null;
}
```

### Operation
| Champ | Type | Règle |
|---|---|---|
| `dateHeure` | ISO 8601 | obligatoire |
| `jour` | `YYYY-MM-DD` | jour local dérivé de `dateHeure`, indexé |
| `operateur` | `'WU' \| 'RIA' \| 'MG'` | obligatoire |
| `type` | `'ENVOI' \| 'RECEPTION'` | obligatoire (RECEPTION = réception / retrait) |
| `montantCentimes` | entier > 0 | montant principal, hors frais |
| `devise` | code ISO 4217 | défaut `EUR` |
| `fraisCentimes` | entier ≥ 0 | frais payés par le client, séparés du principal |
| `commissionCentimes` | entier ≥ 0 | part de l'agent (si connue) |
| `reference` | texte optionnel | n° de transaction |
| `mtcn` | texte optionnel | MTCN / référence opérateur |
| `client` | texte optionnel | nom ou identifiant client |
| `statut` | `'brouillon' \| 'validee' \| 'annulee'` | seules les `validee` comptent |
| `motifAnnulation` | texte | obligatoire si `annulee` |
| `commentaire` | texte optionnel | |
| `importId`, `ligneImport` | optionnels | traçabilité import |
| `empreinte` | texte | clé de détection de doublons |

### Depot (dépôt en banque)
`dateHeure`, `jour`, `montantCentimes`, `devise`, `repartition: { operateur, montantCentimes }[]` (somme = montant, au moins une ligne), `reference?`, `banque?`, `compteMasque?` (uniquement les 4 derniers caractères, ex. `•••• 1234`), `commentaire?`, `pieceJointeId?`, `statut: 'valide' | 'annule'`, `motifAnnulation?`.

### PieceJointe
`id`, `nom`, `typeMime` (liste blanche D‑19 : `image/jpeg`, `image/png`, `image/webp`, `image/heic`, `image/heif`, `application/pdf`), `tailleOctets` (≤ 10 Mo), `contenu: Blob`, `creeLe`.

### Journee (clé = `jour`)
`statut: 'ouverte' | 'cloturee'`, `balancesConstatees: Partial<Record<Operateur, centimes>>`, `commentaire?`, `clotureeLe?`, `clotureePar?`, `figee?` (montants figés à la clôture, D‑19), `demo?` (D‑19), `historique: { action: 'cloture' | 'reouverture' | 'saisie_constatee', le, par, justification?, figeeAnterieure? }[]`, `modifieLe`, `version`.

### ImportLot
`id`, `nomFichier`, `tailleOctets`, `empreinteFichier` (SHA‑256), `profilId`, `importeLe`, `poste`, `statut: 'brouillon' | 'valide' | 'annule'`, `rapport: { total, importees, ignorees, erreurs, doublons, lignes: { numero, statut: 'importee' | 'ignoree' | 'erreur' | 'doublon', messages: string[], correction?: string }[] }`.

### ProfilImport
Voir D‑09.

### AuditEntree (append‑only, jamais modifiée ni supprimée)
`id`, `horodatage`, `poste`, `action` (`creation`, `modification`, `validation`, `annulation`, `suppression`, `restauration`, `purge`, `import`, `validation_import`, `annulation_import`, `export`, `cloture`, `reouverture`, `saisie_constatee`, `parametres`, `sauvegarde`, `restauration_sauvegarde`, `verrouillage`), `entite` (`operation`, `depot`, `journee`, `import`, `profil_import`, `parametres`, `systeme`), `entiteId?`, `resume` (phrase lisible en français), `avant?`, `apres?`.

### OutboxSynchro (préparation synchro multi‑appareils)
`id` (auto‑incrément), `entite`, `entiteId`, `action` (`upsert` | `delete`), `horodatage`, `version`. Alimentée par chaque écriture des repositories ; **aucun consommateur** tant qu'il n'y a pas de backend.

### Parametres (enregistrement unique, clé `'parametres'`)
Voir D‑06 pour les valeurs par défaut.

## D‑05 — Règles de calcul de la balance ✅

1. Balance initiale de chaque opérateur : **0 €**.
2. Seules les opérations `statut = 'validee'`, non supprimées (`supprimeLe = null`) et en devise `EUR` sont comptées. Les autres devises déclenchent une alerte « devise non gérée » et sont exclues (⏳ à confirmer si l'utilisateur traite d'autres devises).
3. **ENVOI** : balance due `+= montantCentimes + partFrais`.
4. **RÉCEPTION / RETRAIT** : balance due `-= montantCentimes`.
5. `partFrais` dépend du paramètre par opérateur `fraisDansBalance` 🔁 :
   - `'aucun'` (défaut) : 0 — les frais sont suivis à part, la balance ne reflète que le principal (conforme au cahier des charges) ;
   - `'frais'` : `fraisCentimes` ;
   - `'frais_moins_commission'` : `fraisCentimes − commissionCentimes`.
6. **Dépôts en banque** : si `depotsReduisentBalance = true` 🔁 (défaut), chaque ligne de répartition d'un dépôt `valide` non supprimé diminue la balance de l'opérateur concerné (le dépôt règle la dette envers l'opérateur). Si `false`, les dépôts sont suivis séparément et comparés aux mouvements attendus sans modifier la balance.
7. La balance peut être négative.
8. **Traçabilité** : la fonction `journalBalance()` produit la liste chronologique des mouvements `{ horodatage, source: 'operation' | 'depot', sourceId, operateur, variationCentimes, balanceApresCentimes, balanceGlobaleApresCentimes }` ; toute balance affichée est la somme exacte de ces mouvements.
9. Balance globale = somme des balances des trois opérateurs.

### Journée
- **Ouverture** (par opérateur) = balance calculée à la fin du jour précédent (cumul de tous les mouvements antérieurs au jour).
- **Clôture calculée** = ouverture + envois − réceptions − dépôts (selon D‑05.6).
- **Constatée** = saisie manuelle de fin de journée (par opérateur, optionnelle).
- **Écart** = constatée − calculée. Alerte si `|écart| > toleranceEcartCentimes`.
- Une journée **clôturée** est en lecture seule : aucune création/modification/suppression d'opération ou de dépôt datée de ce jour. **Réouverture** possible avec justification obligatoire (≥ 10 caractères), tracée dans `historique` et dans l'audit.
- Comparaisons : veille, même jour semaine précédente (J‑7), même jour mois précédent (M‑1).

## D‑06 — Paramètres par défaut 🔁

| Paramètre | Défaut |
|---|---|
| `nomPoste` | `Caisse 1` |
| `deviseParDefaut` | `EUR` |
| `fraisDansBalance` | `{ WU: 'aucun', RIA: 'aucun', MG: 'aucun' }` |
| `depotsReduisentBalance` | `true` |
| `seuilMontantInhabituelCentimes` | 300 000 (3 000 €) |
| `seuilSoldeNegatifCentimes` | 100 000 (alerte si balance < −1 000 €) |
| `toleranceEcartCentimes` | 100 (1 €) |
| `fenetreDoublonMinutes` | 10 |
| `verrouillage` | désactivé ; délai d'inactivité 10 min quand activé |
| `rappelSauvegardeJours` | 7 |

## D‑07 — Alertes ✅

Produites par une fonction pure `detecterAlertes(contexte)` → `{ id, niveau: 'info' | 'attention' | 'critique', type, message, lien? }[]` :

| Type | Condition |
|---|---|
| `operation_incoherente` | montant ≤ 0, montant > seuil inhabituel, date dans le futur, frais > montant, devise ≠ EUR, brouillon de plus de 24 h |
| `solde_negatif` | balance d'un opérateur < −seuil |
| `ecart_rapprochement` | \|constatée − calculée\| > tolérance pour une journée |
| `import_erreurs` | lot d'import contenant des lignes en erreur, ou lot resté en brouillon |
| `doublon_potentiel` | voir D‑08 |
| `journee_non_cloturee` | journée passée avec opérations mais non clôturée |
| `sauvegarde_ancienne` | dernière sauvegarde > `rappelSauvegardeJours` |
| `cloture_modifiee` | (D‑19, niveau attention) journée clôturée dont le recalcul actuel diffère des montants figés à sa clôture ; lien vers la journée (une alerte par journée, regroupées au‑delà de 3) |

## D‑08 — Doublons ✅

- **Doublon fort** : même opérateur + même `mtcn` (ou même `reference` si pas de MTCN), normalisés (majuscules, sans espaces ni tirets).
- **Doublon probable** : même opérateur, même type, même montant, écart d'horodatage ≤ `fenetreDoublonMinutes`.
- `empreinte = operateur|type|montantCentimes|jour|refNormalisee`. À l'import, un doublon fort est **ignoré par défaut** (l'utilisateur peut forcer l'import) ; un doublon probable est importé en brouillon avec avertissement. **Complété par D‑17** : ligne strictement identique = doublon fort à l'import ; marque persistante `doublonPotentielDe` ; la validation d'un lot ne valide jamais une opération marquée.

## D‑09 — Import CSV : architecture évolutive ✅

Pipeline en étapes indépendantes et testables :

```
Fichier → [1] lecture octets → [2] détection encodage (BOM, UTF‑8 strict, repli windows‑1252)
        → [3] détection séparateur (, ; \t |) → [4] parsing PapaParse
        → [5] application du ProfilImport (mapping colonnes → champs, conversions)
        → [6] validation (règles séparées, Zod) → [7] détection doublons
        → [8] aperçu + rapport → [9] écriture en BROUILLON (lot) → [10] validation définitive ou annulation du lot
```

- **ProfilImport** (stocké en base, exportable/importable en JSON) : `nom`, `operateur` (fixe) ou colonne opérateur, `encodage` (`auto` | `utf-8` | `windows-1252` | `iso-8859-1` | `utf-16le`), `separateur` (`auto` | `,` | `;` | `\t` | `|`), `lignesAIgnorer`, `aEntete`, `mapping: Partial<Record<ChampImport, string>>` (nom de colonne ou index), `formatDate` (ex. `dd/MM/yyyy HH:mm`), `separateurDecimal`, `valeursType: { ENVOI: string[], RECEPTION: string[] }`, `typeSelonSigne` (montant négatif ⇒ réception), `valeursOperateur?`, `valeursParDefaut`, `version`.
- **Ajouter un nouveau format** = créer un profil (via l'UI ou un fichier `src/import-csv/profils/predefinis/*.ts`) + déposer un échantillon anonymisé dans `docs/samples/` + un test de non‑régression. **Aucune modification du moteur.** Guide : `docs/IMPORT_CSV.md`.
- Les **règles de validation** sont des fonctions pures déclarées dans `src/import-csv/validation/regles.ts` (une règle = `{ code, message, verifier(ligne, contexte) }`), activables/désactivables.
- Format réel des opérateurs : ⏳ **inconnu** — les profils livrés sont des *gabarits génériques* à ajuster dès réception des fichiers réels.

## D‑10 — Format des exports CSV ✅

- Séparateur `;`, encodage UTF‑8 **avec BOM** (ouverture correcte dans Excel FR), décimales à la virgule, dates `JJ/MM/AAAA HH:mm`, en‑têtes en français. Protection contre l'injection de formules (préfixe `'` pour les cellules commençant par `=`, `+`, `-`, `@`, tabulation ou retour chariot) sauf montants numériques.
- Chaque export est tracé dans l'audit.

## D‑11 — Offline‑first & PWA ✅

- Données métier exclusivement dans IndexedDB ; `navigator.storage.persist()` demandé au premier lancement.
- Service Worker Workbox : précache de l'app shell et des assets ; `navigateFallback: index.html` ; page `offline.html` pour toute ressource non disponible.
- Mise à jour : invite « Nouvelle version disponible » (pas de rechargement forcé pendant une saisie).
- Prévention de la perte de données : brouillons de formulaires sauvegardés automatiquement (debounce) ; `beforeunload` si un formulaire est modifié et non enregistré ; écritures Dexie transactionnelles.
- Sauvegarde complète : export **JSON** (données) ou **ZIP** (données + pièces jointes), optionnellement **chiffré** (AES‑GCM 256, clé dérivée PBKDF2‑SHA‑256, 310 000 itérations, sel et IV aléatoires). Restauration avec validation Zod et aperçu avant remplacement.
- Sauvegarde automatique locale : instantané quotidien conservé dans IndexedDB (7 derniers) + rappel d'export externe.

## D‑12 — Sécurité & confidentialité ✅

- Aucune donnée n'est transmise à un service externe ; aucune télémétrie ; aucune police ou script tiers chargé depuis un CDN.
- Numéro de compte bancaire : seuls les 4 derniers caractères sont stockés (`compteMasque`).
- Verrouillage local optionnel par **code PIN** (4 à 8 chiffres) : hachage PBKDF2 + sel, jamais stocké en clair ; verrouillage après inactivité ; 5 essais puis temporisation progressive. Biométrie (WebAuthn) : ⏳ évolution future, hors périmètre initial.
- Le PIN est une protection d'usage (accès au poste), **pas** un chiffrement des données au repos : documenté dans l'aide.
- En‑têtes recommandés pour l'hébergement (`public/_headers`) : CSP stricte (`default-src 'self'`), `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `frame-ancestors 'none'`. CSP aussi en `<meta>` dans `index.html`.
- React échappe le contenu ; interdiction de `dangerouslySetInnerHTML`. Toutes les entrées (formulaires, CSV, restauration) passent par Zod.
- CSRF : sans objet tant qu'il n'y a pas de backend ; traité par D‑20 (cookie SameSite=Strict, en-tête personnalisé, contrôle d'Origin avec repli `Sec-Fetch-Site`) avec l'API de synchronisation.

## D‑13 — Interface ✅

- 100 % français, `lang="fr"`, formats `fr-FR`.
- Mobile : barre de navigation basse (Accueil, Journée, **+ Saisie**, Balances, Plus) ; PC : barre latérale.
- Saisie rapide : formulaire d'opération en un écran, pavé numérique mobile (`inputmode="decimal"`), opérateur et type en gros boutons, raccourci clavier `N` (nouvelle opération) sur PC.
- Accessibilité : cibles ≥ 44 px, contraste AA, focus visible, libellés explicites, annonces `aria-live` pour les confirmations, navigation clavier complète, support `prefers-reduced-motion` et mode sombre.
- Couleurs d'opérateurs neutres (pas de logos ni chartes graphiques des marques).

## D‑14 — Stratégie de tests ✅

- **Unitaires** (Vitest) : tout `domaine/` et `import-csv/` en TDD — montants, balances, journée, alertes, doublons, encodage, séparateur, mapping, règles.
- **Intégration** (Vitest + `fake-indexeddb`) : repositories, audit, corbeille, clôture/réouverture, import brouillon → validation → annulation, sauvegarde/restauration.
- **Composants** (Testing Library) : formulaires clés.
- **E2E** (Playwright, Chromium préinstallé) : saisie d'opération → balance, clôture de journée, import CSV d'un échantillon, fonctionnement hors‑ligne après premier chargement, audit axe‑core sur les écrans principaux, rendus mobile (390 px) et PC (1280 px).

## D‑15 — Organisation du travail ✅

- L'orchestrateur rédige le plan, délègue par lots à des sous‑agents à **périmètre de fichiers disjoint**, vérifie (build, tests, lint) puis **commite lui‑même** après chaque lot. Les sous‑agents ne commitent pas.
- Le cahier des charges reçu était tronqué à la section « Organisation par sous‑agents » ; le découpage en sous‑agents est donc défini par l'orchestrateur (voir `PLAN.md`).

## D‑16 — Restauration de sauvegarde et PIN ✅ (lot 2F, révisée le 2026‑12‑01 — revues #9 et K)

- Le **code PIN est propre à chaque appareil** : il n'est jamais inclus dans une sauvegarde et une restauration ne le modifie pas (une sauvegarde transportée sur un autre appareil ne déverrouille rien et ne verrouille pas l'appareil cible).
- La restauration **remplace toutes les données métier** dans une transaction unique (tout ou rien) mais **conserve les instantanés locaux**, dont un instantané « avant restauration » créé automatiquement : une restauration malencontreuse reste réversible.
- **Journal d'audit conservé (append‑only)** : la restauration ne vide jamais l'audit local ; les entrées d'audit de la sauvegarde y sont **fusionnées** (dédoublonnage par identifiant ; en cas de divergence sur un même identifiant, la version locale est conservée et la divergence est signalée). Restaurer un instantané d'hier n'efface donc pas l'audit du jour, et une sauvegarde falsifiée ne peut pas effacer l'historique local.
- L'entrée `restauration_sauvegarde` enregistre l'**empreinte SHA‑256 du fichier** restauré (fichier chiffré tel quel ; contenu de l'instantané pour une copie locale), sa **date annoncée** (`meta.creeLe`), les **compteurs avant/après par table**, le nombre d'entrées d'audit ajoutées et divergentes. **Pas de signature HMAC** : une sauvegarde non chiffrée peut être modifiée ; limite documentée dans `docs/SECURITE.md` (§4).
- À la restauration, les champs dérivés sont contrôlés (revue #10) : `dateHeure` normalisée en UTC, `jour` ≠ jour local de la date ⇒ **refus** (fichier altéré ou autre fuseau), `refNormalisee` et `empreinte` recalculées ; montants bornés à ±`MONTANT_MAX_CENTIMES` dans les schémas.
- **Justificatif hors liste blanche** (revue K, défaut n° 1) : un justificatif joint avant la liste blanche (GIF, BMP, AVIF, TIFF…, ou tout autre type) ne fait plus refuser la sauvegarde entière. À la lecture, il est **accepté et retypé `application/octet-stream`** (`TYPE_MIME_TELECHARGEMENT_SEUL`) : conservé, téléchargeable, **jamais affiché ni ouvert** (un SVG n'est donc jamais restauré comme image). Le schéma en base (`schemaPieceJointe`) accepte ce type ; la saisie (`schemaNouvellePieceJointe`, `preparerPieceJointe`) le refuse toujours. L'**aperçu de restauration** l'annonce (« N justificatif(s) d'un format non pris en charge seront disponibles en téléchargement seulement »), l'**export** le signale (dialogue / notification), et l'entrée d'audit `restauration_sauvegarde` trace les pièces retypées avec leur type d'origine (`apres.piecesRetypees`). L'export garde le type d'origine dans le fichier (le retypage n'a lieu qu'à la lecture).
- Instantanés locaux : un par jour (au démarrage si le dernier a plus de 24 h), **7 quotidiens/manuels conservés** ; les instantanés « **avant restauration** » sont **exclus de cette rotation** (les **3** plus récents sont conservés à part) ; sans pièces jointes (taille maîtrisée) ; les pièces jointes ne sont protégées que par les exports ZIP.
- La protection `beforeunload` n'est armée que pendant une écriture IndexedDB en cours (middleware Dexie), pour ne pas importuner l'utilisateur à chaque fermeture.

## D‑17 — Import : règles de sûreté ✅ (revue de code, 2026‑12‑01)

Une revue indépendante a montré que l'import pouvait compter deux fois une opération, en perdre ou en lire une fausse. Règles adoptées (détail et messages : `docs/IMPORT_CSV.md` §2) :

1. **Réimport d'un fichier corrigé / doublons** (complète D‑08)
   - À l'import, une ligne **strictement identique** à une opération enregistrée (même opérateur, type, montant, **même minute**, sans MTCN/référence ni client contradictoires) est un **doublon fort**, même sans MTCN : ignorée par défaut, forçable. Deux lignes identiques **du même fichier** restent un doublon probable (deux clients peuvent envoyer la même somme).
   - Un doublon probable (ou un doublon fort forcé) est importé en brouillon avec une **marque persistante** : `Operation.doublonPotentielDe?: string` (id de l'opération répétée, ou de l'autre ligne du lot). Ajout compatible au schéma (`schemaOperationBase`, facultatif) : les sauvegardes antérieures restent valides. Pas d'index (base v1 inchangée) : la recherche part des opérations du lot (index `importId`).
   - `validerLot` (`validerImport`) **relance la détection** contre les opérations **validées** au moment de la validation et **ne valide jamais en masse** une opération marquée (marque encore valable : opération répétée ni à la corbeille ni annulée) ou nouvellement repérée : elle reste en brouillon, reçoit la marque, et est renvoyée dans `enBrouillon` avec un motif lisible. Le lot passe en `valide` ; l'audit dit « N validées, M laissées en brouillon (doublons possibles) ».
   - Option explicite `validerAussi` (id → ids des doublons **présentés**) : la boîte de confirmation liste ces opérations **nommément** ; une opération n'est validée que si aucun autre doublon n'est apparu depuis. Sinon, validation une par une (`validerOperation`), proposée dans le lot.
2. **Structure du fichier** : un guillemet non refermé ou mal placé (erreur PapaParse `Quotes`) **bloque l'import** (`TableauCsv.erreurs` → `problemesGeneraux`, numéro de ligne physique) ; `importerEnBrouillon` refuse toute analyse qui porte un problème général. Les fins de ligne sont unifiées avant découpage (CRLF et LF mélangés fusionnaient deux lignes). Un saut de ligne dans une cellule utile (tout champ sauf le commentaire) met la ligne en erreur (règle non désactivable `saut_de_ligne`).
3. **Nombre de cellules incohérent** (`colonnes_incoherentes`) : **erreur** par défaut (valeurs décalées) ; cellules vides en trop à la fin tolérées ; désactivable explicitement, avec un avertissement affiché.
4. **Montants** : `parserMontant` n'accepte plus un premier groupe de milliers « 0 » (« 0.500 » = 0,50 €) ; « (12) » = −12, « (-12) » refusé. À l'import en séparateur **automatique**, la convention est **déduite par colonne** (à défaut, des autres colonnes de montants du fichier) ; une valeur ambiguë (« 1,500 », « 1.500 ») sans preuve est une **erreur** (« Précisez le séparateur décimal du profil »), jamais devinée. La saisie manuelle garde le comportement D‑03.
5. **Type** : une valeur de type présente mais non reconnue est une erreur `type_connu`, même avec `typeSelonSigne` (le signe ne décide que si la cellule est vide).
6. **Statut ≠ type** : nouveau champ d'import `statut` (ajout à `CHAMPS_IMPORT`, compatible avec les profils existants) ; « Statut/Status/État » ne sont plus des synonymes du type ; « Payé/Paid » ne sont plus des réceptions d'office (retirés aussi des gabarits WU et RIA). Règle `transaction_annulee` : une valeur *annulée, remboursée, refusée, rejetée, void, reversal, extourne, échouée, expirée…* dans la colonne statut ou type **ignore** la ligne par défaut, avec un message ; « Importer quand même » la force (option d'analyse `forcerLignes`, qui remplace `forcerDoublons`).
7. **Lignes de total** : reconnues seulement si la date est vide (aucun chiffre) et qu'une cellule annonce un total, ou si la **première** cellule commence par « Total »/« Sous‑total » hors colonne de texte libre. Une vraie ligne à la date mal formée reste une ligne (en erreur).
8. **Corrections de l'assistant** : corrections et « Importer quand même » sont effacés dès que la lecture, le profil, les colonnes ou la conversion changent, avec le message « Les corrections ont été réinitialisées » (numéros de ligne et valeurs converties ne correspondent plus).
9. **Dates ambiguës** : sans profil (réglage ponctuel), si toutes les dates se lisent jour/mois **et** mois/jour avec des résultats différents, l'assistant ne devine pas : il demande le format à l'étape « Colonnes » (aperçu des deux lectures) et bloque la vérification tant qu'il n'est pas choisi. Un profil choisi ou reconnu fixe le format.

## D‑18 — Lot 3 : performance, notifications, E2E ✅ (2026‑12‑01)

1. **Données de calcul partagées** (`src/donnees/cacheCalcul.ts`) : tout calcul sur l'historique complet (balances, journal, récapitulatif, comparaisons, alertes, totaux, recherche) lit opérations, dépôts, journées et lots via `…PourCalcul()` — une lecture par session, invalidée table par table par l'événement Dexie `storagemutated` (écritures locales et des autres onglets). Ne plus appeler `db.operations.toArray()` pour un calcul. Mesures et méthode : `docs/PERFORMANCE.md`.
2. **Instantané quotidien** : lu dans une transaction en lecture seule et écrit dans une transaction limitée à `instantanes`, déclenché après 1 minute sans interaction (ou onglet en arrière-plan). Plus jamais de verrou en écriture sur toute la base pendant la lecture.
3. **Notifications au-dessus des dialogues** : conteneur des toasts en `popover="manual"` (couche supérieure), replacé au sommet quand un toast arrive pendant un dialogue modal ; comme la page est alors inerte, le message est aussi annoncé dans une région `aria-live` interne au dialogue.
4. **Dépôts** : en modification, `null` efface un champ facultatif (compte, banque, référence, commentaire).
5. **Restauration** : fichier refusé au-delà de 200 Mo, avant toute lecture.
6. **Typographie française** (`typographie()`) appliquée par les composants d'interface aux textes passés en chaîne.
7. **E2E** : horloge de départ fixée (mardi 1er décembre 2026, 16 h 30, Paris) pour des tests indépendants de l'heure d'exécution ; service worker bloqué sauf specs dédiées ; mesures de performance à part (`npm run perf`).


## D‑19 — Revue de code (lot J) : clôture figée, démonstration, sûreté des écritures ✅ (2026‑12‑01, complétée par la revue K — point 10)

Une revue indépendante a relevé des cas où un montant affiché pouvait changer sans trace, une donnée être écrasée ou mélangée. Décisions de l'orchestrateur, appliquées :

1. **Clôture figée** (revue #8). À la clôture, la journée **fige** ses montants (`Journee.figee`, facultatif) : ouverture, totaux envois / réceptions / dépôts (nombre, total, frais, commission, impact sur la balance), clôture calculée **par opérateur et globale**, et les **paramètres de calcul utilisés** (`fraisDansBalance`, `depotsReduisentBalance`, devise). L'historique jusqu'au jour est lu dans la transaction de clôture (aucune écriture concurrente ne s'intercale).
   - Une journée **clôturée** affiche ses montants **figés** ; ses écarts de rapprochement (constatée − calculée) se mesurent sur la clôture figée (alerte `ecart_rapprochement` comprise). Si le recalcul actuel de l'historique diffère, l'écran Journée affiche « **Écart depuis la clôture : X €** » (par opérateur) avec son explication (écriture antérieure, ou paramètre de calcul modifié), et l'alerte `cloture_modifiee` (D‑07, niveau attention) pointe vers la journée.
   - Les balances (tableau de bord, Balances) et l'ouverture des journées **ouvertes** restent la somme exacte des mouvements (D‑05.8) : le figeage ne s'applique qu'à l'affichage d'une journée clôturée.
   - Une écriture (opération validée, dépôt qui réduit la balance) datée d'**avant** la dernière journée clôturée reste possible, mais l'interface demande une **confirmation explicite** : « Cette modification changera l'ouverture des journées clôturées suivantes : … » (création, modification qui change la balance, validation, restauration ; avertissement dans les dialogues d'annulation et de suppression ; couverture complète : point 10). Les repositories ne bloquent pas (le verrou D‑05 ne porte que sur le jour clôturé lui‑même).
   - **Réouverture** : les montants figés sont retirés de la journée et conservés dans l'événement de réouverture (`EvenementJournee.figeeAnterieure`) ; la **re‑clôture** fige de nouveaux montants. L'audit garde aussi `avant`/`apres`.
   - **Compatibilité** : une journée clôturée sans montants figés (données antérieures, sauvegardes v1) est recalculée comme avant. Schéma Dexie inchangé (champ non indexé).
   - Les montants figés ne servent **pas** de points de reprise pour accélérer les calculs : ils ne seraient identiques au recalcul que si rien n'a changé depuis la clôture, ce qui ne se sait qu'en relisant l'historique (voir `docs/PERFORMANCE.md` §4).
2. **Données de démonstration** (revue #14). Chargement refusé si la base n'est pas **totalement vide** (aucune opération, aucun dépôt, aucune journée, aucun lot). Chaque opération, dépôt et journée de démonstration porte la marque **`demo: true`** (champ facultatif). Paramètres › « **Retirer les données de démonstration** » (confirmation) supprime définitivement ces seuls enregistrements, journées clôturées comprises, avec une entrée d'audit `purge` (l'audit n'est jamais effacé). Une journée de démonstration qui contient aussi des données réelles est conservée (marque retirée) et nommée dans le compte rendu. Les journées clôturées qui restent sont **refigées sans la démonstration** dans la même transaction (revue K, point 10).
3. **Justificatifs** (revue #17) : liste blanche `image/jpeg`, `image/png`, `image/webp`, `image/heic`, `image/heif`, `application/pdf` (saisie). Un justificatif d'un autre type déjà en base n'est jamais ouvert ni affiché : téléchargement forcé en binaire. À la restauration, un type hors liste est retypé `application/octet-stream` au lieu de faire refuser la sauvegarde (revue K, voir D‑16).
4. **Sauvegarde externe** (revue #19) : avec `showSaveFilePicker` (Chrome, Edge), la date de dernière sauvegarde n'est mise à jour qu'**après l'écriture réussie** du fichier ; sinon (téléchargement), l'application demande « **Le fichier a‑t‑il bien été enregistré ?** » avant de la mettre à jour.
5. **Brouillons d'édition** (revue #7) : la clé du brouillon d'une modification inclut la **version** de l'enregistrement (`operation-<id>-v<version>`, `depot-<id>-v<version>`) ; un brouillon d'une version périmée n'est jamais réappliqué (il est purgé) ; un brouillon de la même version est restauré avec un bandeau « Brouillon restauré » ; la version attendue est **figée à l'ouverture** du formulaire (conflit détecté par `ErreurConflitVersion`).
6. **Saisie d'un montant** (revue #13) : `ChampMontant` distingue champ **vidé** (effacement volontaire) et saisie **illisible** (`onChange(centimes, { invalide })`) ; une balance constatée illisible bloque l'enregistrement et n'efface jamais la valeur enregistrée.
7. **Récapitulatif de journée** (revue #15) : ligne « Part des frais intégrée » quand des frais entrent dans la balance, dépôts signalés « sans effet sur la balance » quand D‑05.6 est désactivé ; l'export CSV du récapitulatif a les colonnes « Part des frais dans la balance » et « Dépôts déduits de la balance » (les colonnes s'additionnent).
8. **Verrouillage** (revue #16, revue K) : « Verrouiller maintenant » verrouille aussi les autres onglets (BroadcastChannel). Chaque essai de PIN est **réservé avant la vérification** (PBKDF2) : une transaction vérifie la temporisation **et** compte l'essai comme un échec (temporisation posée dès le seuil) ; des essais simultanés (plusieurs onglets) au‑delà du seuil sont temporisés sans être vérifiés, et un essai interrompu (onglet fermé pendant la vérification) reste compté. Un succès remet le compteur à zéro dans une transaction qui relit les paramètres et ne réécrit jamais le champ `pin` ; si le code a été changé pendant la vérification, l'ancien code ne déverrouille pas.
9. **Import** (suites D‑17) : badge « Doublon possible de … » (lien) dans la liste et le détail des opérations ; une opération marquée `doublonPotentielDe` produit une alerte `doublon_potentiel` même hors de la fenêtre de détection ; avec « type selon le signe », un type explicite d'envoi contredit par un montant négatif donne l'avertissement `type_signe_incoherent` ; l'analyse d'import lit l'historique via le cache partagé (D‑18).
10. **Revue K (2026‑12‑01) : suites de la clôture figée et sûreté des écritures**
    - **Couverture de la confirmation** (défaut n° 3) : toute écriture qui change une balance, datée d'avant une journée clôturée, passe par `useConfirmationEcritureAnterieure` (création, modification, validation — y compris depuis la page Journée et les brouillons restants d'un lot —, restauration depuis la corbeille ou le détail) ou affiche `AvertissementJoursClotures` dans son dialogue (annulation, suppression — y compris depuis la page Journée —, validation d'un lot, **annulation d'un lot validé**). « Restaurer » depuis la notification de suppression renvoie à la corbeille quand une journée clôturée suit (la page qui portait la confirmation a pu être quittée).
    - **Messages exacts** (défaut n° 5) : l'écart depuis la clôture (encadré, alerte `cloture_modifiee`, export) n'existe que si **un montant** recalculé diffère d'un montant figé (`ecartDepuisCloture.montantsModifies` : ouverture, totaux ou clôture calculée ; l'alerte compare ouverture et clôture calculée par opérateur). Un paramètre modifié sans effet chiffré donne au plus une note discrète. Les **causes** sont identifiées en recalculant avec les paramètres de la clôture (`causes.ecritures`, `causes.parametres`) ; quand les deux jouent, les deux sont expliquées. La confirmation d'écriture antérieure distingue les journées **figées** (montants conservés, écart signalé) des journées clôturées **non figées** (antérieures à D‑19 : montants recalculés).
    - **Retrait de la démonstration** (défaut n° 4, complète le point 2) : une journée clôturée qui reste (réelle, ou de démonstration conservée) a figé des montants calculés **avec** la démonstration. La confirmation **liste ces journées** ; le retrait les **refige dans la même transaction** : la part de la démonstration est calculée seule, avec les paramètres de la clôture, et soustraite des montants figés (`retirerDeClotureFigee`) — un écart réel apparu depuis la clôture reste donc signalé tel quel. L'ancien figeage est conservé dans un événement d'historique `refigeage` (justification « Retrait des données de démonstration », `figeeAnterieure`), avec une entrée d'audit `refigeage` par journée ; l'entrée `purge` les nomme. Aucune alerte `cloture_modifiee` ne subsiste si rien d'autre n'a changé.
    - **Double déclenchement** (défaut n° 2) : toute action qui écrit est protégée par un **verrou synchrone** (`useActionUnique`, `src/ui/actionUnique.ts`), posé avant tout `await` (la confirmation D‑19 lit la base) et levé à la fin (succès, erreur ou renoncement) ; `ConfirmerDialogue` l'applique à toutes les confirmations ; l'assistant d'import refuse un second « Importer » tant que le premier n'est pas terminé.

## D‑20 — Synchronisation multi-appareils chiffrée (Netlify + Neon) ✅ (2026‑12‑02)

Le propriétaire est seul utilisateur mais travaille sur plusieurs appareils (PC au comptoir, téléphone). Spec approuvée : `docs/superpowers/specs/2026-12-02-synchro-neon-design.md` ; plan : `docs/superpowers/plans/2026-12-02-synchro-neon.md`. Elle complète D‑04 (métadonnées de synchro et outbox, désormais consommée) et D‑12 (la phrase « sans backend » devient « sans synchronisation, rien ne quitte l'appareil »). Détail : `docs/SECURITE.md` §7, `docs/ARCHITECTURE.md` §13, `docs/DEPLOIEMENT.md` §8.

1. **Approche : coffre chiffré de bout en bout** (retenue par le propriétaire, face aux tables lisibles côté serveur et à l'application en ligne seulement). Chaque appareil garde une copie locale complète (hors ligne d'abord) et envoie des **paquets opaques** (gzip + AES-GCM, données additionnelles `table/id`) ; Netlify et Neon ne peuvent rien lire. La synchronisation est **facultative** : sans compte, l'application est inchangée. Un seul compte, une seule personne.
2. **Clés** (appareil) : mot de passe (≥ 12 caractères, normalisé NFC) → PBKDF2‑SHA‑256 **600 000 itérations** → HKDF en **clé de connexion** (envoyée au serveur) et **clé d'emballage** (ne quitte jamais l'appareil). **Clé de données** AES‑GCM 256 **aléatoire**, stockée côté serveur **emballée** : changer de mot de passe ne rechiffre rien. La clé de données **brute** est conservée dans IndexedDB de l'appareil connecté (nécessaire pour la ré-emballer ; la `CryptoKey` utilisée pour chiffrer est, elle, non extractible ; le stockage brut n'ajoute pas de risque réaliste : un script capable de le lire lirait de toute façon les données en clair de la même base) ; elle est effacée par « Déconnecter cet appareil ». Un nombre d'itérations imposé par le serveur **inférieur à 310 000 est refusé**.
3. **Hachage côté serveur : PBKDF2‑SHA‑256 via WebCrypto, 100 000 itérations, sel de 16 octets** (la spec citait scrypt, sans en fixer les paramètres). Les entrées hachées (clé dérivée de 256 bits, code de secours de 125 bits) ont déjà une forte entropie ; WebCrypto garde le code serveur sans `node:` et testable dans le même environnement que les tests.
4. **Serveur : une seule fonction Netlify `/api/*`** (`netlify/functions/api.mts`), même origine que l'application : **CSP inchangée** (`connect-src 'self'`), pas de CORS. Base Neon (`@neondatabase/serverless`), région **`aws-eu-central-1`** ; **schéma créé et migré automatiquement** par la fonction (migrations 1 et 2) ; vérification du bundle par `npm run verifier:serveur`. Code partagé appareil/serveur dans `src/domaine/synchro.ts` (imports relatifs obligatoires côté serveur). Offres gratuites ; quota affiché 512 Mo, alerte à 80 %.
5. **Compte, sessions et secours.**
   - Création protégée par un **code d'inscription** `SYNCHRO_CODE_INSCRIPTION` (variable d'environnement, usage unique : un seul compte possible) ; **code de secours** généré sur l'appareil, **affiché une seule fois** (le serveur n'en garde que le hachage), **dès que le compte existe** et que l'état local est enregistré : le premier envoi complet suit en arrière-plan et rien ne peut plus faire échouer le parcours (une erreur est notée ; une outbox impossible à remplir fait demander « Fusionner »). Création refusée tant que l'appareil contient la démonstration.
   - Cookie `ct_session` `HttpOnly; Secure; SameSite=Strict`, **90 jours glissants** (cookie ré-émis à la prolongation), seul le condensé du jeton est stocké ; appareils listés et révocables ; **anti-CSRF** : en-tête `X-Compta-Transfert: 1` toujours exigé, et `Origin` identique à celle de la requête, ou `Origin` absente / « null » (WebKit sous `Referrer-Policy: no-referrer`) **avec `Sec-Fetch-Site: same-origin`** ; tout le reste est refusé.
   - Un `500` est journalisé avec le nom de l'erreur, son code (SQLSTATE) et un message d'au plus 200 caractères, chaînes de connexion `postgres://` masquées ; jamais de corps de requête, de cookie ni de `DATABASE_URL`.
   - **Temporisation** de la connexion et du secours : mêmes paliers que le PIN, clés **globales** (compte unique), **sérialisées par verrou consultatif**. **Risque accepté** : un tiers peut garder connexion et secours bloqués (≤ 15 min par fenêtre) pendant que les appareils déjà connectés continuent de synchroniser.
   - **Mot de passe oublié** : avec un appareil encore connecté, code de secours + nouveau mot de passe (ré-emballage de la clé de données, toutes les sessions révoquées) ; **refusé si le compte a été recréé** (identité du compte = date de création `creeLe`). Sans appareil connecté, le code de secours autorise seulement la **remise à zéro** du compte en ligne ; elle exige toujours le code de secours.
6. **Protocole.**
   - **Révisions globales** croissantes attribuées sous verrou consultatif (**un pull ne saute jamais** une révision) ; pull page par page (≤ 500 enregistrements **et ≤ 4 Mo de contenu**, toujours au moins un enregistrement : la réponse reste sous la limite des fonctions Netlify), push **par lots** (≤ 4 Mo, un changement par enregistrement relu dans Dexie) ; application distante directement dans Dexie, **sans écho ni audit supplémentaire**.
   - **Génération** du compte, incrémentée par une restauration ; justificatifs en morceaux chiffrés de 1 Mo.
   - **Audit en ajout seul** sur le serveur (jamais supprimé, même par une restauration).
   - **Conflits** : la modification la plus récente l'emporte (`modifieLe`, puis `version`, puis le distant) ; les **journées sont fusionnées** sans perdre d'événement de clôture ou de réouverture ; les **paramètres** : seul le sous-ensemble de calcul circule (jamais `nomPoste`, PIN, date de sauvegarde) ; **toute version écartée est conservée** dans une entrée d'audit `conflit_synchro`.
   - Une version distante qu'un appareil ne sait pas lire (application plus ancienne) n'est **jamais écrasée** par une modification locale : état `donnee_distante_invalide`, « mettez à jour l'application ».
7. **Raccordement d'un appareil** : choix explicite **« Fusionner » / « Remplacer »** (« Fusionner » refusé si l'appareil contient la démonstration ; « Remplacer » crée d'abord un instantané « avant restauration ») ; les **justificatifs ne sont jamais vidés** ; la reconnexion du **même compte** est une simple reconnexion (curseur et révisions conservés) ; l'outbox obsolète d'un appareil **sans données** est purgée à la connexion, **dans la transaction qui active la synchro** (aucun cycle ne peut la voir). Après création, connexion, raccordement ou mot de passe réinitialisé, la synchronisation est **confiée au planificateur** : le dialogue se ferme aussitôt et la progression (« Réception des données… N éléments reçus ») s'affiche dans Paramètres › Synchronisation.
8. **Restauration d'une sauvegarde sur un appareil synchronisé** : tout le compte revient à cet état. Préalable : un cycle de synchro complet réussi. Drapeau persisté `restaurationAPropager` + `restaurationId` (**idempotent côté serveur**), posé dans **une seule transaction locale atomique** ; états `restauration_en_attente` (hors ligne : transmise au retour de la connexion) et `restauration_concurrente` (une autre restauration est passée entre-temps : choix Fusionner / Remplacer, avec copie de sécurité). Les appareils restés sur l'ancienne génération sont refusés puis proposent Fusionner / Remplacer.
9. **Déclencheurs** : démarrage, retour au premier plan (`visibilitychange`, `focus`), `online`, **3 s après une écriture**, **toutes les 5 min** tant que l'application est visible (jamais toutes les 60 s : la base gratuite Neon resterait éveillée) ; **délai de 30 s par requête**, lecture du corps comprise. Jamais de blocage de la saisie.
   - **Un seul cycle à la fois entre onglets** : `synchroniser()` prend lui-même un verrou Web Locks exclusif **attendu** (`verrou.ts`, repli sur une file de l'onglet sans `navigator.locks`), quel que soit l'appelant ; les **réécritures en masse** (activation, raccordement, déconnexion, restauration d'une sauvegarde) prennent le même verrou et ne s'intercalent donc jamais dans un cycle. Verrou non réentrant, ordre d'acquisition unique (file puis Web Lock) : pas d'interblocage.
   - Le planificateur ne détient jamais ce verrou : il garde son drapeau « un cycle à la fois » dans l'onglet, avec **un cycle de rattrapage** ; un déclencheur automatique **s'abstient** si un autre onglet détient le verrou, une demande explicite attend son tour.
10. **Limites connues, assumées** :
    - le routage `/api/*` face à la règle SPA `/* /index.html 200` de `_redirects` est **à vérifier au déploiement** (`curl …/api/sante`) ;
    - **pas de synchronisation en arrière-plan** application fermée ;
    - « la plus récente gagne » dépend des **horloges des appareils** (la version écartée reste dans l'audit) ;
    - le serveur voit des métadonnées (tables, identifiants, tailles, dates) et peut supprimer ou rejouer une ancienne version ;
    - copie en ligne irrécupérable sans mot de passe ni code de secours (les données locales des appareils restent intactes) ;
    - la copie en ligne ne remplace pas les sauvegardes exportées.
11. **Règles de couches** : primitives crypto dans `src/securite/`, moteur dans `src/donnees/synchro/`, serveur dans `serveur/` ; le serveur n'importe que `src/domaine/**` et `src/securite/pin.ts`, **par chemins relatifs**, jamais `@/` (règle ESLint). Tests : serveur de test `creerServeurDeTest` (routeur réel sur PGlite) et appareils simulés `creerAppareils` (`src/test/`), E2E `npm run e2e:synchro` (deux navigateurs contre `scripts/serveur-local.ts`).
