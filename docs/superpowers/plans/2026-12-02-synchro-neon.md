# Synchronisation multi-appareils chiffrée (Netlify + Neon) — plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** publier Compta-Transfert sur Netlify et synchroniser, chiffrées de bout en bout, les données d'un même propriétaire entre son PC et son téléphone, avec Neon comme base serveur.

**Architecture :** chaque appareil garde sa base Dexie complète. Un moteur de synchronisation (`src/donnees/synchro/`) consomme l'outbox existante, chiffre chaque enregistrement (`src/securite/`) et l'échange avec une API générique (`serveur/`) servie par une fonction Netlify unique (`/api/*`, même origine). Cette API range des paquets opaques dans Neon : révisions croissantes, numéro de génération, conflits résolus sur l'appareil.

**Tech Stack :** React 19, Dexie 4, Zod 4, WebCrypto (PBKDF2, HKDF, AES-GCM), `CompressionStream`, Netlify Functions v2 (`@netlify/functions`), `@neondatabase/serverless` (Pool), `@electric-sql/pglite` (tests), `tsx` (serveur local), Vitest, Playwright.

**Spec :** `docs/superpowers/specs/2026-12-02-synchro-neon-design.md` (approuvée). Lire la spec avant chaque tâche.

## Global Constraints

- Interface **100 % en français**. Accessibilité identique à l'existant : cibles ≥ 44 px, focus visible, `aria-live` poli pour les états, mode sombre, mouvements réduits.
- Synchronisation **facultative** : sans compte, rien ne change. Les 802 tests unitaires et les 110 E2E existants restent verts.
- **CSP inchangée** (`connect-src 'self'`) : l'API est servie sous `/api/*` de la même origine.
- **Aucun secret dans le dépôt.** `DATABASE_URL` et `SYNCHRO_CODE_INSCRIPTION` vivent uniquement dans les variables d'environnement Netlify. Ne jamais afficher `DATABASE_URL` dans un journal ou dans le chat.
- Clés et compte :
  - PBKDF2-SHA-256 côté appareil : `ITERATIONS_SYNCHRO = 600_000` (≥ 310 000 exigé par la spec) ;
  - mot de passe d'au moins `LONGUEUR_MIN_MOT_DE_PASSE_SYNCHRO = 12` caractères ;
  - clé de données AES-GCM 256 aléatoire, stockée emballée côté serveur ;
  - code de secours affiché une seule fois.
- Session :
  - cookie `ct_session`, attributs `Path=/api; HttpOnly; Secure; SameSite=Strict` ;
  - durée 90 jours glissants ;
  - en-tête anti-CSRF `X-Compta-Transfert: 1` et contrôle de `Origin` sur toute méthode autre que GET/HEAD.
- Temporisation serveur : mêmes paliers que le PIN, via `ESSAIS_AVANT_TEMPORISATION` et `dureeTemporisationMs` de `src/securite/pin.ts` (5 essais, puis 30 s, doublée jusqu'à 15 min).
- Hachage serveur des secrets : **PBKDF2-SHA-256 via WebCrypto, 100 000 itérations, sel de 16 octets.**
  - La spec citait scrypt, mais ses paramètres étaient laissés au constructeur. Les entrées hachées (clé dérivée de 256 bits, code de secours de 125 bits) ont déjà une forte entropie.
  - WebCrypto garde le code serveur sans `node:` et donc testable dans le même environnement.
- Limites :
  - `TAILLE_MAX_LOT = 4 * 1024 * 1024` octets par requête (limite Netlify : environ 6 Mo) ;
  - `TAILLE_MORCEAU_PIECE = 1024 * 1024` ;
  - `LIMITE_PULL = 500` ;
  - quota affiché : 512 Mio, alerte à 80 %.
- Déclencheurs de synchro :
  - démarrage, `visibilitychange` (visible), `focus`, `online` ;
  - écriture locale avec anti-rebond `DELAI_ANTI_REBOND_MS = 3_000` ;
  - toutes les `INTERVALLE_SYNCHRO_MS = 5 * 60_000` tant que l'application est visible ;
  - **jamais** d'interrogation toutes les 60 s.
- Neon : région **`aws-eu-central-1`** (Francfort), offres gratuites.
- Règles de couches :
  - primitives crypto dans `src/securite/`, moteur dans `src/donnees/synchro/`, serveur dans `serveur/` ;
  - le serveur n'importe que `src/domaine/**` et `src/securite/pin.ts`, **par chemins relatifs, jamais `@/`** (le bundler Netlify ne lit pas les alias) ;
  - les modules partagés n'importent à l'exécution que par chemins relatifs.
- Fin de chaque tâche : `npm run verifier` vert (typecheck, lint, tests, build), puis commit.

## Review Focus

1. **Saisie pendant une synchro en cours** : une opération enregistrée entre le pull et le push ne doit jamais être perdue ni marquée envoyée à tort. Test en tâche 9.
2. **Connexion coupée au milieu d'un lot ou d'un justificatif** : le curseur n'avance jamais au-delà d'un enregistrement non appliqué, et le cycle suivant reprend là où il s'est arrêté. Test en tâche 9.
3. **Deux onglets ouverts sur le même appareil** : un seul cycle de synchro à la fois, sans double envoi. Test en tâche 10.
4. **Session expirée ou révoquée depuis l'autre appareil** : statut « Reconnectez cet appareil », modifications en attente conservées. Tests en tâches 9 et 12.
5. **Donnée distante illisible ou invalide** (déchiffrement impossible, refus du schéma Zod) : l'enregistrement est ignoré et signalé, le reste se synchronise, le curseur avance. Test en tâche 9.

---

### Task 1 : Protocole partagé et règles de fusion (domaine pur)

**Files :**
- Create : `src/domaine/synchro.ts`, `src/domaine/fusionSynchro.ts`
- Modify : `src/domaine/types.ts`
  - ajouter `'audit'` à `ENTITES_SYNCHRO` ;
  - ajouter `'conflit_synchro'` et `'synchronisation'` à `ACTIONS_AUDIT` ;
  - ajouter `'synchronisation'` à `ENTITES_AUDIT`.
- Modify : les libellés d'audit (`src/pages/Audit/**`, libellés français des actions) pour les nouvelles valeurs.
- Test : `src/domaine/synchro.test.ts`, `src/domaine/fusionSynchro.test.ts`

**Interfaces :**
- Produces (`src/domaine/synchro.ts`, uniquement `zod` et `./types` en imports relatifs) :
  - `TABLES_SYNCHRO = ['operations','depots','piecesJointes','journees','importLots','profilsImport','audit','parametres'] as const`, `type TableSynchro` ;
  - `TABLE_DE_ENTITE: Record<EntiteSynchro, TableSynchro>` ;
  - `TABLES_METIER_SYNCHRO = ['operations','depots','piecesJointes','journees','importLots','profilsImport'] as const` ;
  - constantes : `TAILLE_MAX_LOT`, `TAILLE_MAX_CONTENU = 512 * 1024` (caractères base64), `TAILLE_MORCEAU_PIECE`, `LIMITE_PULL`, `ENTETE_CSRF = 'X-Compta-Transfert'`, `ITERATIONS_SYNCHRO`, `LONGUEUR_MIN_MOT_DE_PASSE_SYNCHRO`, `QUOTA_OCTETS = 512 * 1024 * 1024` ;
  - `CODES_ERREUR_API = ['requete_invalide','non_connecte','csrf','compte_existant','compte_absent','code_invalide','identifiants_invalides','temporise','generation_perimee','trop_volumineux','introuvable','interne'] as const`, `type CodeErreurApi` ;
  - schémas Zod et types inférés :
    - `schemaEnregistrementServeur` `{table, id: string 1..200, rev: int ≥ 1, supprime: boolean, contenu: string ≤ TAILLE_MAX_CONTENU}` ;
    - `schemaChangement` `{table, id, revBase: int ≥ 0, supprime, contenu}` ;
    - `schemaRequetePush` `{generation: int ≥ 1, changements: max 500}` ;
    - `schemaResultatPush` : union discriminée sur `statut`, entre `{statut:'accepte', table, id, rev}` et `{statut:'conflit', table, id, actuel: EnregistrementServeur}` ;
    - `schemaReponsePush` `{resultats}` ;
    - `schemaReponsePull` `{generation, enregistrements, curseur: int ≥ 0, termine: boolean}` ;
    - `schemaEtatCompte` `{existe: boolean, sel?: string, iterations?: int, generation?: int}` ;
    - `schemaCreationCompte` `{codeInscription, sel, iterations, cleConnexion, cleDonneesEmballee, codeSecours, nomAppareil}` ;
    - `schemaConnexion` `{cleConnexion, nomAppareil: 1..60}` ;
    - `schemaReponseConnexion` `{cleDonneesEmballee, generation, appareilId}` ;
    - `schemaChangementMotDePasse` `{ancienneCleConnexion, sel, iterations, cleConnexion, cleDonneesEmballee}` ;
    - `schemaSecours` `{codeSecours, sel, iterations, cleConnexion, cleDonneesEmballee, nomAppareil}` ;
    - `schemaRemiseAZero` `{codeSecours}` ;
    - `schemaAppareil` `{id, nom, creeLe, vuLe, courant: boolean}` ;
    - `schemaErreurApi` `{code, message, reessayerDansMs?}`.
- Produces (`src/domaine/fusionSynchro.ts`) :
  - `type Gagnant = 'local' | 'distant'` ;
  - `choisirGagnant(local: {modifieLe: string; version?: number}, distant: {modifieLe: string; version?: number}): Gagnant` : `modifieLe` le plus récent, puis la `version` la plus grande ; égalité complète → `'distant'` (le serveur fait référence, déterministe des deux côtés) ;
  - `fusionnerJournees(a: Journee, b: Journee): Journee` ;
  - `CHAMPS_PARAMETRES_SYNCHRONISES = ['deviseParDefaut','fraisDansBalance','depotsReduisentBalance','seuilMontantInhabituelCentimes','seuilSoldeNegatifCentimes','toleranceEcartCentimes','fenetreDoublonMinutes','rappelSauvegardeJours'] as const` ;
  - `type ParametresSynchronises` = ces champs + `modifieLe` ;
  - `extraireParametresSynchronises(p: Parametres): ParametresSynchronises` ;
  - `appliquerParametresSynchronises(local: Parametres, distant: ParametresSynchronises): Parametres` (garde `nomPoste`, `verrouillage`, `derniereSauvegardeLe`, `version + 1`) ;
  - `horodatageEnregistrement(valeur: Record<string, unknown>): string` (`modifieLe` ?? `creeLe` ?? `horodatage`).

- [ ] **Step 1 : écrire les tests qui échouent**

```ts
// fusionSynchro.test.ts
it('choisirGagnant : le plus récent gagne, puis la version, égalité → distant', () => {
  expect(choisirGagnant({ modifieLe: '2026-12-02T10:00:01Z' }, { modifieLe: '2026-12-02T10:00:00Z' })).toBe('local');
  expect(choisirGagnant({ modifieLe: 'X', version: 3 }, { modifieLe: 'X', version: 2 })).toBe('local');
  expect(choisirGagnant({ modifieLe: 'X', version: 2 }, { modifieLe: 'X', version: 2 })).toBe('distant');
});
it('fusionnerJournees ne perd aucun événement et suit le plus récent', () => {
  // a : clôturée à 18:00 (figee A) ; b : ouverte, saisie_constatee à 17:00 et réouverture à 19:00 (justification)
  const f = fusionnerJournees(a, b);
  expect(f.historique.map((e) => `${e.action}@${e.le}`)).toEqual(['saisie_constatee@…17:00', 'cloture@…18:00', 'reouverture@…19:00']);
  expect(f.statut).toBe('ouverte');            // l'événement le plus récent est la réouverture (b)
  expect(f.version).toBe(Math.max(a.version, b.version) + 1);
  expect(fusionnerJournees(a, a).historique).toHaveLength(a.historique.length); // dédoublonnage (action, le, par)
});
it('appliquerParametresSynchronises garde les champs propres à l’appareil', () => {
  const r = appliquerParametresSynchronises(localAvecPin, { ...extraireParametresSynchronises(distant), modifieLe: 'T' });
  expect(r.verrouillage).toEqual(localAvecPin.verrouillage);
  expect(r.nomPoste).toBe(localAvecPin.nomPoste);
  expect(r.toleranceEcartCentimes).toBe(distant.toleranceEcartCentimes);
});
// synchro.test.ts
it('schemaChangement refuse un contenu trop long et une table inconnue', () => { … safeParse(...).success === false … });
it('TABLE_DE_ENTITE couvre chaque entité synchronisable', () => {
  for (const e of ENTITES_SYNCHRO) expect(TABLES_SYNCHRO).toContain(TABLE_DE_ENTITE[e]);
});
```

- [ ] **Step 2 : lancer et voir échouer**
  - Run : `npx vitest run src/domaine/synchro.test.ts src/domaine/fusionSynchro.test.ts`
  - Attendu : échec (modules absents).

- [ ] **Step 3 : implémenter les deux modules et les ajouts d'énumérations.**
  - `fusionnerJournees` : `historique` = union dédoublonnée par clé `action|le|par`, triée par `le`.
  - La version « de base » est celle dont le dernier événement est le plus récent, à défaut le `modifieLe` le plus récent. Le résultat vaut `{ ...base, historique, version: max + 1, modifieLe: max(a.modifieLe, b.modifieLe) }`.

- [ ] **Step 4 : lancer `npm run verifier`.**
  - Attendu : vert. Les schémas `schemaAuditEntree` et `schemaOutboxSynchro` acceptent les nouvelles valeurs, et les anciennes sauvegardes restent lisibles (`src/sauvegarde/*.test.ts` verts).

- [ ] **Step 5 : commit**, message `Synchro 1 : protocole partagé et règles de fusion`.

---

### Task 2 : Primitives cryptographiques

**Files :**
- Create : `src/securite/clesSynchro.ts`, `src/securite/paquetSynchro.ts`
- Test : `src/securite/clesSynchro.test.ts`, `src/securite/paquetSynchro.test.ts`

**Interfaces :**
- Consumes : `versBase64`, `depuisBase64`, `octetsAleatoires` (`./base64`) ; `ErreurDechiffrement` (`./chiffrement`) ; `TableSynchro` (task 1).
- Produces (`clesSynchro.ts`) :
  - `interface ClesCompte { cleConnexion: string; cleEmballage: CryptoKey }` ;
  - `deriverClesCompte(motDePasse: string, sel: Uint8Array<ArrayBuffer>, iterations: number): Promise<ClesCompte>` : PBKDF2-SHA-256 → 256 bits importés en clé HKDF → HKDF-SHA-256 (sel vide) avec info `'compta-transfert/connexion'` (32 octets exportés en base64) et info `'compta-transfert/emballage'` (AES-GCM 256, non extractible) ;
  - `genererCleDonnees(): Uint8Array<ArrayBuffer>` (32 octets aléatoires, clé brute) ;
  - `importerCleDonnees(brute: Uint8Array<ArrayBuffer>): Promise<CryptoKey>` (AES-GCM, non extractible, `encrypt`/`decrypt`) ;
  - `emballerCleDonnees(brute: Uint8Array<ArrayBuffer>, cleEmballage: CryptoKey): Promise<string>` : base64(`iv12 ‖ AES-GCM(brute)`), données additionnelles `'compta-transfert/cle-donnees'` ;
  - `deballerCleDonnees(emballee: string, cleEmballage: CryptoKey): Promise<Uint8Array<ArrayBuffer>>` : lève `ErreurDechiffrement('Mot de passe incorrect.')` si la clé est fausse ;
  - `genererCodeSecours(): string` : 25 caractères base32 Crockford (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`), 5 groupes de 5 séparés par `-` ;
  - `normaliserCodeSecours(saisie: string): string` : majuscules, sans espaces ni tirets, `O→0`, `I/L→1`.
- Produces (`paquetSynchro.ts`) :
  - `chiffrerEnregistrement(cle: CryptoKey, table: TableSynchro, id: string, valeur: unknown): Promise<string>` ;
  - `dechiffrerEnregistrement(cle: CryptoKey, table: TableSynchro, id: string, contenu: string): Promise<unknown>` ;
  - `chiffrerOctets(cle: CryptoKey, aad: string, octets: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>>` ;
  - `dechiffrerOctets(cle: CryptoKey, aad: string, paquet: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>>`.
  - Format d'un enregistrement : base64(`0x01 ‖ iv12 ‖ AES-GCM(gzip(JSON))`), données additionnelles `${table}/${id}`.
  - Format des octets : `iv12 ‖ AES-GCM`.
  - Toute erreur lève `ErreurDechiffrement`.

- [ ] **Step 1 : écrire les tests qui échouent**

```ts
it('même mot de passe et même sel → même clé de connexion ; autre mot de passe → autre clé', async () => { … });
it('la clé de données emballée ne se déballe qu’avec le bon mot de passe', async () => {
  const brute = genererCleDonnees();
  const e = await emballerCleDonnees(brute, (await deriverClesCompte('mot de passe long', sel, 1000)).cleEmballage);
  await expect(deballerCleDonnees(e, (await deriverClesCompte('autre mot de passe', sel, 1000)).cleEmballage)).rejects.toThrow(ErreurDechiffrement);
});
it('code de secours : format, normalisation tolérante', () => {
  expect(genererCodeSecours()).toMatch(/^([0-9A-HJKMNP-TV-Z]{5}-){4}[0-9A-HJKMNP-TV-Z]{5}$/);
  expect(normaliserCodeSecours(' abcde-o1il ')).toBe('ABCDE0111');
});
it('aller-retour d’un enregistrement ; un paquet déplacé vers un autre id est refusé', async () => {
  const c = await chiffrerEnregistrement(cle, 'operations', 'a', { montant: 1234 });
  expect(await dechiffrerEnregistrement(cle, 'operations', 'a', c)).toEqual({ montant: 1234 });
  await expect(dechiffrerEnregistrement(cle, 'operations', 'b', c)).rejects.toThrow(ErreurDechiffrement);
  await expect(dechiffrerEnregistrement(cle, 'depots', 'a', c)).rejects.toThrow(ErreurDechiffrement);
});
it('la compression réduit un enregistrement répétitif', async () => { expect((await chiffrerEnregistrement(cle, 'audit', 'x', { t: 'a'.repeat(10_000) })).length).toBeLessThan(2_000); });
```

- [ ] **Step 2 : lancer et voir échouer** : `npx vitest run src/securite/clesSynchro.test.ts src/securite/paquetSynchro.test.ts`.
- [ ] **Step 3 : implémenter.**
  - Compression : `new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()`, et l'inverse avec `DecompressionStream`.
- [ ] **Step 4 : `npm run verifier`**, attendu vert.
- [ ] **Step 5 : commit**, message `Synchro 2 : clés du compte et paquets chiffrés`.

---

### Task 3 : Base locale v2, audit dans l'outbox, état local de synchro

**Files :**
- Create : `src/donnees/synchro/types.ts`, `src/donnees/synchro/etat.ts`
- Modify :
  - `src/donnees/db.ts` : `SCHEMA_V2 = { ...SCHEMA_V1, synchro: 'cle', revisionsSynchro: 'cle' }`, `base.version(2).stores(SCHEMA_V2)` ; ajouter les deux tables à `TABLES` et au type ;
  - `src/donnees/commun.ts` : `ecrireAudit` ajoute aussi une entrée d'outbox `{entite:'audit', entiteId: <id de l'entrée>, action:'upsert', version: 1}` ;
  - `src/sauvegarde/format.ts` : `TABLES_SAUVEGARDEES` exclut aussi `synchro` et `revisionsSynchro`.
- Test : `src/donnees/synchro/etat.test.ts`, `src/donnees/db.test.ts` (créer s'il n'existe pas).

**Interfaces :**
- Produces (`types.ts`) :
  - `interface EtatSynchroLocal { cle:'etat'; actif: boolean; generation: number; curseur: number; appareilId: string | null; derniereSynchroLe: string | null; raccordement: 'fait' | 'premier' | 'generation'; derniereErreur: string | null; ignores: number }` ;
  - `raccordement` vaut `'premier'` quand un premier raccordement est à choisir, `'generation'` après une restauration faite ailleurs ;
  - `interface CleDonneesLocale { cle:'cle-donnees'; octets: Uint8Array<ArrayBuffer> }` ;
  - `interface RevisionSynchro { cle: string; rev: number; empreinte?: string }`.
- Produces (`etat.ts`) :
  - `cleRevision(table: TableSynchro, id: string): string` (`${table}/${id}`) ;
  - `lireEtatSynchro(): Promise<EtatSynchroLocal>` (défaut : inactif, génération 0, curseur 0, raccordement `'fait'`) ;
  - `modifierEtatSynchro(modifs: Partial<Omit<EtatSynchroLocal,'cle'>>): Promise<EtatSynchroLocal>` ;
  - `enregistrerCleDonnees(brute: Uint8Array<ArrayBuffer>): Promise<void>` ;
  - `lireCleDonneesBrute(): Promise<Uint8Array<ArrayBuffer> | null>` ;
  - `lireCleDonnees(): Promise<CryptoKey | null>` (import mis en cache mémoire) ;
  - `oublierSynchroLocale(): Promise<void>` (vide `synchro` et `revisionsSynchro`, purge le cache).

- [ ] **Step 1 : écrire les tests qui échouent**

```ts
it('une base v1 existante passe en v2 sans perte', async () => { /* créer une Dexie v1 nommée, y écrire une opération, rouvrir avec creerBase(nom) → opération présente, tables synchro vides */ });
it('chaque écriture d’audit ajoute une entrée d’outbox « audit »', async () => {
  await journaliser({ action: 'export', entite: 'systeme', resume: 'x' });
  const o = await db.outbox.where('[entite+entiteId]').between(['audit', ''], ['audit', '￿']).toArray();
  expect(o).toHaveLength(1);
});
it('les sauvegardes n’incluent pas les tables de synchro', () => { expect(TABLES_SAUVEGARDEES).not.toContain('synchro'); expect(TABLES_SAUVEGARDEES).not.toContain('revisionsSynchro'); });
it('état par défaut, modification, oubli', async () => { … expect((await lireEtatSynchro()).actif).toBe(false) … oublierSynchroLocale() → lireCleDonnees() === null … });
```

- [ ] **Step 2 : lancer et voir échouer.**
- [ ] **Step 3 : implémenter.**
  - Toute transaction qui appelle `ecrireAudit` inclut déjà `outbox` via `TABLES_TRACE`.
  - Lancer toute la suite : une transaction qui l'oublierait échoue avec `NotFoundError`. La corriger en ajoutant `db.outbox` à ses tables.
- [ ] **Step 4 : `npm run verifier`**, vert. Les tests de restauration comptent toujours les mêmes tables.
- [ ] **Step 5 : commit**, message `Synchro 3 : base v2, audit dans l'outbox, état local`.

---

### Task 4 : Socle serveur (base, migrations, crypto, HTTP)

**Files :**
- Create : `serveur/base.ts`, `serveur/migrations.ts`, `serveur/crypto.ts`, `serveur/http.ts`, `serveur/test/basePglite.ts`, `tsconfig.serveur.json`
- Modify :
  - `package.json` : dépendances `@neondatabase/serverless@^1.2.2` et `@netlify/functions@^6.1.2` ; devDependencies `@electric-sql/pglite@^0.6.1` et `tsx@^4.23.15` ; script `typecheck` complété par `&& tsc --noEmit -p tsconfig.serveur.json` ;
  - `tsconfig.json` (référence) ;
  - `vitest.config.ts` : `include` complété par `'serveur/**/*.test.ts'` ;
  - `eslint.config.js` : bloc `serveur/**`, `netlify/**`, `scripts/**` avec `globals.node` et `no-restricted-imports` interdisant `@/*`, `react`, `dexie`.
- Test : `serveur/migrations.test.ts`, `serveur/crypto.test.ts`, `serveur/http.test.ts`. Chaque fichier de test serveur commence par `// @vitest-environment node`.

**Interfaces :**
- Produces (`base.ts`) :
  - `interface Requeteur { requete<T extends Record<string, unknown>>(texte: string, parametres?: readonly unknown[]): Promise<T[]> }` ;
  - `interface Base extends Requeteur { transaction<T>(fn: (tx: Requeteur) => Promise<T>): Promise<T>; fermer(): Promise<void> }` ;
  - `creerBaseNeon(url: string): Base` : `Pool` de `@neondatabase/serverless`, `BEGIN`/`COMMIT`/`ROLLBACK` sur un client dédié.
- Produces (`test/basePglite.ts`) : `creerBasePglite(): Promise<Base>` (PGlite en mémoire, `migrer` appliqué).
- Produces (`migrations.ts`) :
  - `MIGRATIONS: readonly string[]` ;
  - `migrer(base: Base): Promise<void>` : table `schema_migrations(version int primary key)`, sous `pg_advisory_xact_lock(7243001)`, idempotente ;
  - `migrerUneFois(base: Base): Promise<void>` : mémorisée par processus, réinitialisée si la promesse échoue.
- Migration 1 (contenu exact) :

```sql
CREATE TABLE compte (id smallint PRIMARY KEY CHECK (id = 1), sel text NOT NULL, iterations int NOT NULL,
  hachage_connexion text NOT NULL, cle_donnees_emballee text NOT NULL, hachage_secours text NOT NULL,
  generation int NOT NULL DEFAULT 1, cree_le timestamptz NOT NULL DEFAULT now());
CREATE TABLE sessions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), hachage_jeton text UNIQUE NOT NULL,
  nom_appareil text NOT NULL, cree_le timestamptz NOT NULL DEFAULT now(), vu_le timestamptz NOT NULL DEFAULT now(),
  expire_le timestamptz NOT NULL);
CREATE SEQUENCE revisions;
CREATE TABLE enregistrements (tbl text NOT NULL, id text NOT NULL, rev bigint NOT NULL, supprime boolean NOT NULL,
  contenu text NOT NULL, maj_le timestamptz NOT NULL DEFAULT now(), session_id uuid, PRIMARY KEY (tbl, id));
CREATE INDEX enregistrements_rev ON enregistrements (rev);
CREATE TABLE morceaux_pieces (piece_id text NOT NULL, indice int NOT NULL, contenu bytea NOT NULL, PRIMARY KEY (piece_id, indice));
CREATE TABLE tentatives (cle text PRIMARY KEY, echecs int NOT NULL DEFAULT 0, bloque_jusqu timestamptz);
```

- Produces (`crypto.ts`) :
  - `hacherSecret(secret: string): Promise<string>` : format `pbkdf2-sha256$100000$<sel b64>$<hash b64>` ;
  - `verifierSecret(secret: string, hache: string): Promise<boolean>` (comparaison en temps constant) ;
  - `jetonAleatoire(): string` (32 octets en base64url) ;
  - `hacherJeton(jeton: string): Promise<string>` (SHA-256 hexadécimal) ;
  - `egalTempsConstant(a: string, b: string): boolean`.
- Produces (`http.ts`) :
  - `class ErreurHttp extends Error { statut: number; code: CodeErreurApi; reessayerDansMs?: number }` ;
  - `reponseJson(corps: unknown, statut?: number, entetes?: HeadersInit): Response`, toujours avec `Cache-Control: no-store` ;
  - `reponseErreur(e: unknown): Response` : une erreur inconnue donne 500 `interne`, sans fuite de détail ;
  - `lireCorps<S extends z.ZodType>(req: Request, schema: S, tailleMax?: number): Promise<z.output<S>>` : 413 `trop_volumineux`, 400 `requete_invalide` ;
  - `lireCookie(req: Request, nom: string): string | null` ;
  - `cookieSession(jeton: string | null): string` : `Max-Age=7776000`, ou `0` pour effacer ;
  - `verifierAntiCsrf(req: Request): void`.

- [ ] **Step 1 : écrire les tests qui échouent**

```ts
it('migrer est idempotente', async () => { const b = await creerBasePglite(); await migrer(b); await migrer(b); expect(await b.requete('SELECT count(*)::int AS n FROM schema_migrations')).toEqual([{ n: 1 }]); });
it('transaction annulée sur erreur', async () => { await expect(b.transaction(async (tx) => { await tx.requete("INSERT INTO tentatives (cle) VALUES ('x')"); throw new Error('stop'); })).rejects.toThrow('stop'); expect(await b.requete("SELECT * FROM tentatives")).toEqual([]); });
it('hacherSecret / verifierSecret', async () => { const h = await hacherSecret('s'); expect(await verifierSecret('s', h)).toBe(true); expect(await verifierSecret('t', h)).toBe(false); });
it('anti-CSRF : POST sans en-tête ou d’une autre origine → 403 csrf ; GET libre', () => {
  expect(() => verifierAntiCsrf(new Request('https://a.test/api/x', { method: 'POST', headers: { Origin: 'https://a.test' } }))).toThrow(expect.objectContaining({ statut: 403, code: 'csrf' }));
  expect(() => verifierAntiCsrf(new Request('https://a.test/api/x', { method: 'POST', headers: { Origin: 'https://b.test', 'X-Compta-Transfert': '1' } }))).toThrow();
  expect(() => verifierAntiCsrf(new Request('https://a.test/api/x', { method: 'POST', headers: { Origin: 'https://a.test', 'X-Compta-Transfert': '1' } }))).not.toThrow();
});
it('lireCorps refuse un corps trop gros (413) ou invalide (400)', async () => { … });
it('cookieSession porte HttpOnly, Secure, SameSite=Strict, Path=/api', () => { expect(cookieSession('j')).toMatch(/ct_session=j; Path=\/api; HttpOnly; Secure; SameSite=Strict; Max-Age=7776000/); });
```

- [ ] **Step 2 : lancer et voir échouer** : `npx vitest run serveur`.
- [ ] **Step 3 : implémenter.**
  - Le Pool Neon et PGlite renvoient `bytea` sous des formes différentes (`Buffer` ou `Uint8Array`) : normaliser en `Uint8Array` dans les adaptateurs.
- [ ] **Step 4 : `npm run verifier`**, vert. Le typecheck couvre `tsconfig.serveur.json`.
- [ ] **Step 5 : commit**, message `Synchro 4 : socle serveur (Postgres, migrations, HTTP)`.

---

### Task 5 : Serveur — compte, sessions, temporisation

**Files :**
- Create : `serveur/temporisation.ts`, `serveur/sessions.ts`, `serveur/compte.ts`, `serveur/routeur.ts` (routes de cette tâche ; la tâche 6 en ajoute)
- Test : `serveur/compte.test.ts`, `serveur/test/requetes.ts` (aide de test : `appeler(env, méthode, chemin, corps?, cookie?)` qui ajoute `Origin` et l'en-tête CSRF, et renvoie `{statut, corps, cookie}`)

**Interfaces :**
- Consumes : tasks 1 et 4 ; `ESSAIS_AVANT_TEMPORISATION` et `dureeTemporisationMs` depuis `../src/securite/pin`.
- Produces :
  - `interface Environnement { base: Base; codeInscription: string | undefined; maintenant: () => Date }` ;
  - `traiterRequete(req: Request, env: Environnement): Promise<Response>` ;
  - `DUREE_SESSION_MS = 90 * 24 * 3600 * 1000` ;
  - `exigerSession(tx: Requeteur, req: Request, maintenant: Date): Promise<{ id: string; nomAppareil: string }>` : 401 `non_connecte` ; prolonge `expire_le` si `vu_le` date de plus d'un jour ;
  - `verifierTemporisation(tx, cle, maintenant)` : 429 `temporise` avec `reessayerDansMs` ;
  - `noterEchec(tx, cle, maintenant)` et `effacerTentatives(tx, cle)` ;
  - clés de temporisation : `'connexion'` et `'secours'`, globales (compte unique).
- Routes de cette tâche :

| Méthode et chemin | Session | Effet |
|---|---|---|
| `GET /api/sante` | non | `{ok:true}`, sans accès à la base |
| `GET /api/compte` | non | `EtatCompte` (`sel`, `iterations`, `generation` si le compte existe) |
| `POST /api/compte` | non | 403 `code_invalide` si `env.codeInscription` est absent ou différent (temps constant) ; 409 `compte_existant` ; sinon crée le compte (hachages de `cleConnexion` et du code de secours normalisé) puis une session ; renvoie 201 + cookie + `ReponseConnexion` |
| `POST /api/session` | non | temporisation `'connexion'` ; 401 `identifiants_invalides` ; sinon session + cookie + `ReponseConnexion` |
| `DELETE /api/session` | oui | supprime la session courante ; cookie effacé |
| `GET /api/appareils` | oui | `Appareil[]` |
| `DELETE /api/appareils/:id` | oui | révoque cette session |
| `POST /api/compte/mot-de-passe` | oui | vérifie `ancienneCleConnexion` (temporisation `'connexion'`), remplace sel, itérations, hachage et clé emballée |
| `POST /api/compte/secours` | non | temporisation `'secours'` ; vérifie le code ; remplace les clés ; **révoque toutes les sessions** et en ouvre une nouvelle (cookie) |
| `POST /api/compte/remise-a-zero` | non | temporisation `'secours'` ; vérifie le code ; vide `compte`, `sessions`, `enregistrements`, `morceaux_pieces`, `tentatives` |

- [ ] **Step 1 : écrire les tests qui échouent**

```ts
it('création : mauvais code → 403, bon code → 201 + cookie, seconde création → 409', async () => { … });
it('connexion : mauvaise clé → 401 ; 5 échecs → 429 temporise avec reessayerDansMs = 30000', async () => { … });
it('le cookie ouvre les routes protégées ; sans cookie → 401 non_connecte', async () => { … });
it('révoquer l’appareil B depuis A → B reçoit 401', async () => { … });
it('secours : code faux → 401 ; code juste → clés remplacées, anciennes sessions révoquées', async () => { … });
it('remise à zéro avec le code de secours → GET /api/compte = {existe:false}', async () => { … });
it('POST sans en-tête CSRF → 403 csrf', async () => { … });
it('une erreur interne ne renvoie aucun détail', async () => { /* base qui lève */ expect(corps).toEqual({ code: 'interne', message: 'Erreur interne du serveur.' }); });
```

- [ ] **Step 2 : lancer et voir échouer** : `npx vitest run serveur/compte.test.ts`.
- [ ] **Step 3 : implémenter le routeur** (table méthode + motif de chemin), puis les gestionnaires dans des transactions `env.base.transaction`.
- [ ] **Step 4 : `npm run verifier`**, vert.
- [ ] **Step 5 : commit**, message `Synchro 5 : compte, sessions et temporisation côté serveur`.

---

### Task 6 : Serveur — pull, push, génération, justificatifs

**Files :**
- Create : `serveur/synchro.ts`
- Modify : `serveur/routeur.ts`
- Test : `serveur/synchro.test.ts`

**Interfaces :**
- Consumes : tasks 1, 4 et 5.
- Routes (toutes avec session) :
  - `GET /api/synchro?depuis=<int>&generation=<int>` : 409 `generation_perimee` si la génération diffère ; sinon les `LIMITE_PULL` premières lignes de `rev > depuis` par `rev` croissant, avec `curseur` (dernière `rev` lue, ou `depuis`) et `termine`.
  - `POST /api/synchro` (`RequetePush`) : une transaction, `pg_advisory_xact_lock(7243002)`, contrôle de la génération, puis pour chaque changement :
    - **`audit`** : `INSERT … ON CONFLICT DO NOTHING`, toujours `accepte` (renvoie la `rev` existante si présente) ;
    - **autres tables** : `SELECT … FOR UPDATE`, puis la règle ci-dessous ;
    - **pierre tombale `piecesJointes` acceptée** : supprime les morceaux de la pièce.
  - Règle des autres tables : si la `rev` courante (0 si absente) diffère de `revBase`, le résultat est un `conflit` qui porte `actuel`. Sinon, upsert avec `nextval('revisions')` et le résultat est `accepte`.
  - `POST /api/synchro/restauration` `{generation}` : sous le même verrou, refus si la génération diffère ; sinon vide `enregistrements` et `morceaux_pieces`, incrémente `generation` et renvoie `{generation}`.
  - `GET /api/synchro/espace` : `{octets, quotaOctets: QUOTA_OCTETS}`. `octets` = somme de `octet_length` des contenus et des morceaux.
  - `PUT /api/pieces/:id/:indice?generation=` : corps `application/octet-stream` ≤ `TAILLE_MORCEAU_PIECE + 64`, upsert.
  - `GET /api/pieces/:id/:indice` : octets, ou 404 `introuvable`.

- [ ] **Step 1 : écrire les tests qui échouent**

```ts
it('push accepté puis pull renvoie l’enregistrement avec sa rev', async () => { … expect(pull.enregistrements[0]).toMatchObject({ table: 'operations', id: 'a', rev: 1, supprime: false }); });
it('revBase périmée → conflit portant la version serveur', async () => { … expect(r.resultats[0]).toMatchObject({ statut: 'conflit', actuel: { rev: 1 } }); });
it('création concurrente (revBase 0 sur un id existant) → conflit', async () => { … });
it('audit : doublon ignoré, jamais de conflit', async () => { … });
it('pull paginé : 1 200 lignes → 3 pages, curseurs croissants, termine à la dernière', async () => { … });
it('deux push concurrents produisent des rev sans trou visible par un pull intercalé', async () => { /* Promise.all de deux push + pull : l’union des pulls successifs depuis 0 contient toutes les rev */ });
it('restauration : génération +1, enregistrements vidés, ancien push → 409 generation_perimee', async () => { … });
it('pièce : PUT puis GET identique ; pierre tombale → morceaux supprimés ; morceau trop gros → 413', async () => { … });
it('espace : octets > 0 après un push', async () => { … });
```

- [ ] **Step 2 : lancer et voir échouer** : `npx vitest run serveur/synchro.test.ts`.
- [ ] **Step 3 : implémenter.**
- [ ] **Step 4 : `npm run verifier`**, vert.
- [ ] **Step 5 : commit**, message `Synchro 6 : échange des paquets, génération et justificatifs`.

---

### Task 7 : Fonction Netlify, configuration et serveur local

**Files :**
- Create : `netlify/functions/api.mts`, `netlify.toml`, `scripts/serveur-local.ts`
- Modify : `vite.config.ts` (`server.proxy['/api'] = 'http://localhost:8788'`) ; `package.json` (scripts `"dev:api": "tsx scripts/serveur-local.ts --port 8788 --api-seule"` et `"serveur-local": "tsx scripts/serveur-local.ts"`).
- Test : `scripts/serveur-local.test.ts` (`// @vitest-environment node`), plus une vérification manuelle avec `netlify dev`.

**Interfaces :**
- `api.mts` :
  - `export default async (req: Request, context: Context): Promise<Response>` et `export const config: Config = { path: '/api/*' }` ;
  - `/api/sante` répond avant tout accès à la base ;
  - `DATABASE_URL` absent → 503 `interne` « Base de données non configurée. » ;
  - sinon : `creerBaseNeon`, `migrerUneFois`, `traiterRequete(req, { base, codeInscription: Netlify.env.get('SYNCHRO_CODE_INSCRIPTION'), maintenant: () => new Date() })`, et `context.waitUntil(base.fermer())` dans `finally`.
- `netlify.toml` :

```toml
[build]
  command = "npm run build"
  publish = "dist"
[build.environment]
  NODE_VERSION = "22"
[functions]
  directory = "netlify/functions"
  node_bundler = "esbuild"
```

- `scripts/serveur-local.ts` :
  - `demarrerServeurLocal(options: { port: number; apiSeule?: boolean; codeInscription?: string }): Promise<{ url: string; fermer(): Promise<void> }>` ;
  - serveur `node:http`, `/api/*` vers `traiterRequete` avec `creerBasePglite()` ;
  - sauf en mode `apiSeule`, fichiers de `dist/` servis avec repli SPA vers `index.html` ;
  - code d'inscription : option, sinon `SYNCHRO_CODE_INSCRIPTION`, sinon `'code-local'`.

- [ ] **Step 1 : écrire le test qui échoue** : `demarrerServeurLocal({ port: 0, apiSeule: true })`, puis `fetch(url + '/api/sante')` doit renvoyer `{ ok: true }` et `fetch(url + '/api/compte')` doit renvoyer `{ existe: false }`.
- [ ] **Step 2 : lancer et voir échouer** : `npx vitest run scripts`.
- [ ] **Step 3 : implémenter les trois fichiers.**
- [ ] **Step 4 : vérifier le routage Netlify.**
  - Run : `npm run build && npx netlify-cli@27.22.0 dev --offline --port 8888 --dir dist`, puis :
    - `curl -s localhost:8888/api/sante` doit renvoyer `{"ok":true}` (et non le HTML de l'application) ;
    - `curl -s localhost:8888/journee/2026-12-01 | grep -c '<div id="racine"'` doit renvoyer `1`.
  - Si `/api/*` renvoie du HTML, la règle SPA de `public/_redirects` masque la fonction. Placer avant elle une règle qui exclut `/api/*`, ou passer `preferStatic` selon la documentation Netlify en vigueur, puis revérifier.
- [ ] **Step 5 : `npm run verifier`**, vert.
- [ ] **Step 6 : commit**, message `Synchro 7 : fonction Netlify, netlify.toml, serveur local`.

---

### Task 8 : Client HTTP typé et serveur de test en mémoire

**Files :**
- Create : `src/donnees/synchro/client.ts`, `src/test/serveurSynchro.ts`
- Test : `src/donnees/synchro/client.test.ts`

**Interfaces :**
- Produces (`client.ts`) :
  - `class ErreurApi extends ErreurMetier { statut: number; code: CodeErreurApi; reessayerDansMs?: number }` ;
  - `class ErreurReseau extends ErreurMetier {}` (échec de `fetch`, soit hors ligne) ;
  - `interface ClientApi`, avec les méthodes : `etatCompte()`, `creerCompte(c)`, `connexion(c)`, `deconnexion()`, `appareils()`, `revoquerAppareil(id)`, `changerMotDePasse(c)`, `secours(c)`, `remiseAZero(c)`, `pull(depuis, generation)`, `push(r)`, `restaurationCompte(generation)`, `espace()`, `envoyerMorceau(pieceId, indice, octets, generation)`, `lireMorceau(pieceId, indice)` ;
  - types d'entrée et de sortie : ceux de la task 1 ;
  - `creerClientApi(options?: { base?: string; fetch?: typeof fetch }): ClientApi` : `credentials: 'same-origin'`, en-tête `ENTETE_CSRF: '1'` hors GET, réponses validées par Zod (réponse invalide → `ErreurApi` 500 `interne`) ;
  - `clientApi(): ClientApi` (instance par défaut) et `definirClientApi(c: ClientApi | null): void` (tests).
- Produces (`src/test/serveurSynchro.ts`) : `creerServeurDeTest(): Promise<{ base: Base; codeInscription: string; nouveauClient(): ClientApi; couperReseau(client: ClientApi, coupe: boolean): void; fermer(): Promise<void> }>`.
  - Chaque client a son propre pot à cookies et son propre `fetch` qui appelle `traiterRequete(new Request(new URL(url, 'https://test.local'), init), env)` en ajoutant `Origin: https://test.local`.
  - `couperReseau(client, true)` fait lever `TypeError('Failed to fetch')` à chaque appel de ce client, jusqu'à `couperReseau(client, false)`.

- [ ] **Step 1 : écrire les tests qui échouent** : création, connexion et pull vide de bout en bout via `creerServeurDeTest` ; réseau coupé → `ErreurReseau` ; 429 → `ErreurApi` avec `code: 'temporise'` et `reessayerDansMs`.
- [ ] **Step 2 : lancer et voir échouer.**
- [ ] **Step 3 : implémenter.**
- [ ] **Step 4 : `npm run verifier`**, vert.
- [ ] **Step 5 : commit**, message `Synchro 8 : client HTTP et serveur de test`.

---

### Task 9 : Moteur de synchronisation

**Files :**
- Create : `src/donnees/synchro/serialisation.ts`, `src/donnees/synchro/pieces.ts`, `src/donnees/synchro/moteur.ts`, `src/test/appareils.ts`
- Test : `src/donnees/synchro/moteur.test.ts`, `src/donnees/synchro/serialisation.test.ts`

**Interfaces :**
- Consumes : tasks 1, 2, 3 et 8 ; les schémas Zod existants (`schemaOperation`, `schemaDepot`, `schemaJournee`, `schemaImportLot`, `schemaProfilImport`, `schemaAuditEntree`) pour valider toute donnée reçue.
- Produces (`serialisation.ts`) :
  - `idEnregistrement(table: TableSynchro, valeur: Record<string, unknown>): string` (`journees` → `jour` ; `parametres` → `'parametres'` ; sinon `id`) ;
  - `lireLocal(table, id): Promise<Record<string, unknown> | undefined>` : `piecesJointes` sans `contenu` mais avec `morceaux` ; `parametres` → `extraireParametresSynchronises` ;
  - `class ErreurDonneeDistante extends ErreurMetier {}` ;
  - `appliquerDistant(table, id, valeur: Record<string, unknown> | null, contenuPiece?: Blob): Promise<void>` : sans outbox ni audit ; `null` supprime ; `parametres` → `appliquerParametresSynchronises` ; donnée refusée par Zod → `ErreurDonneeDistante` ;
  - `remplirOutboxComplete(): Promise<void>` : une entrée par enregistrement de chaque table de `TABLES_SYNCHRO` ;
  - `remplirOutboxAudit(): Promise<void>`.
- Produces (`pieces.ts`) :
  - `envoyerContenuPiece(client: ClientApi, cle: CryptoKey, piece: PieceJointe, generation: number): Promise<number>` : chiffre tout le Blob (données additionnelles `piecesJointes/<id>/contenu`), le découpe en tranches de `TAILLE_MORCEAU_PIECE` et renvoie le nombre de morceaux ;
  - `telechargerContenuPiece(client, cle, id: string, morceaux: number, typeMime: string): Promise<Blob>`.
- Produces (`moteur.ts`) :
  - `interface ResultatSynchro { recus: number; envoyes: number; conflits: number; ignores: number; termineLe: string }` ;
  - `class ErreurGenerationPerimee extends ErreurMetier {}` ;
  - `class ErreurRaccordementRequis extends ErreurMetier {}` ;
  - `synchroniser(options?: { client?: ClientApi; maintenant?: () => Date; progression?: (p: { recus: number; envoyes: number }) => void }): Promise<ResultatSynchro>`. `progression` est appelée après chaque page reçue et chaque lot envoyé, et sert à la barre de progression du premier téléchargement (spec §6.7).
- Produces (`src/test/appareils.ts`) : `creerAppareils(): { activer(nom: string): Promise<void> }`. Simule plusieurs appareils sur l'unique `db` : il sauvegarde en mémoire toutes les tables de l'appareil courant, puis recharge celles de l'appareil activé (Blobs compris).

Algorithme de `synchroniser` (ce que les signatures ne fixent pas) :

```
pré-conditions : état actif, sinon ErreurMetier « Synchronisation non activée » ;
                 raccordement ≠ 'fait' → ErreurRaccordementRequis.
1. PULL, page par page jusqu'à `termine` ; pour chaque enregistrement, par rev croissante :
   - déchiffrer et valider ; échec → ignores += 1, enregistrement sauté, curseur avance ;
   - si piecesJointes non supprimée : télécharger les morceaux (échec réseau → arrêt du cycle,
     curseur laissé à la rev précédente) ;
   - si l'outbox ne contient aucune entrée pour (table, id) : appliquerDistant ;
   - sinon, conflit :
       journees → fusionnerJournees, appliquée localement, entrée d'outbox gardée ;
       autres → choisirGagnant(local, distant) :
         distant gagne → appliquerDistant + entrées d'outbox de cet enregistrement supprimées ;
         local gagne → entrée d'outbox gardée ;
       dans tous les cas : audit `conflit_synchro` (avant = version écartée, apres = retenue)
       écrit par `ecrireAudit`, qui l'ajoute à l'outbox : l'autre appareil le reçoit aussi ;
   - audit reçu : ajouté s'il est absent (jamais remplacé) ;
   - revisionsSynchro[table/id] = rev ; écrire le curseur à la fin de chaque page (même transaction).
2. PUSH :
   - idMax = dernier id d'outbox au départ ;
   - regrouper les entrées ≤ idMax par (table, id) et relire l'état local actuel ;
   - absent localement → pierre tombale, contenu = chiffrement de {modifieLe: maintenant} ;
   - parametres : sauté si l'empreinte (JSON) du sous-ensemble synchronisé égale celle mémorisée ;
   - piecesJointes : morceaux envoyés avant l'enregistrement ;
   - revBase = revisionsSynchro ?? 0 ; lots ≤ TAILLE_MAX_LOT ; client.push ;
   - accepte → revision = rev, entrées ≤ idMax de cet enregistrement supprimées ;
   - conflit → même résolution qu'au pull avec `actuel` ; local gagne ou fusion → renvoyé au tour
     suivant (au plus 3 tours par cycle).
3. état : derniereSynchroLe = maintenant, derniereErreur = null, ignores.
Erreurs :
  409 generation_perimee → état.raccordement = 'generation', lever ErreurGenerationPerimee ;
  401 → état.derniereErreur = 'non_connecte' (l'interface affiche « Reconnectez cet appareil »),
        outbox intacte, ErreurApi relancée ;
  ErreurReseau → état inchangé, relancée.
```

- [ ] **Step 1 : écrire les tests qui échouent** (deux « appareils » A et B via `creerAppareils` et un même `creerServeurDeTest`)

```ts
it('une opération créée sur A apparaît sur B après synchroniser() des deux côtés', async () => { … });
it('suppression propagée (pierre tombale)', async () => { … });
it('A et B modifient la même opération hors ligne : la plus récente gagne, audit conflit_synchro sur l’appareil perdant', async () => { … });
it('même jour clôturé sur A, constatée saisie sur B : aucun événement perdu', async () => { … });
it('paramètres : la règle de calcul suit, le PIN et le nom du poste restent locaux', async () => { … });
it('justificatif de 2,5 Mo : 3 morceaux, Blob identique sur B', async () => { … });
it('écriture locale pendant le push : reste en attente et part au cycle suivant', async () => { /* client dont push() déclenche creerOperation() avant de répondre */ }); // Review Focus 1
it('réseau coupé au téléchargement d’un justificatif : curseur avant la pièce, reprise complète au cycle suivant', async () => { … }); // Review Focus 2
it('session révoquée : ErreurApi non_connecte, outbox intacte, derniereErreur = non_connecte', async () => { … }); // Review Focus 4
it('contenu illisible côté serveur : enregistrement ignoré, les autres appliqués, ignores = 1', async () => { /* UPDATE enregistrements SET contenu = 'xx' via base */ }); // Review Focus 5
it('génération changée ailleurs → ErreurGenerationPerimee et raccordement = generation', async () => { … });
it('aucune écriture d’outbox pour les données reçues (pas d’écho)', async () => { … });
it('opération reçue sur un jour clôturé localement : montants figés inchangés, alerte cloture_modifiee présente (D-19)', async () => { … });
it('progression appelée avec des compteurs croissants', async () => { … });
```

- [ ] **Step 2 : lancer et voir échouer** : `npx vitest run src/donnees/synchro`.
- [ ] **Step 3 : implémenter `serialisation.ts`, `pieces.ts` puis `moteur.ts`.**
- [ ] **Step 4 : tests de la tâche, puis `npm run verifier`**, vert. `npm run perf` ne régresse pas (comparer avec `docs/PERFORMANCE.md`).
- [ ] **Step 5 : commit**, message `Synchro 9 : moteur de synchronisation`.

---

### Task 10 : Planificateur et état observable

**Files :**
- Create : `src/donnees/synchro/planificateur.ts`, `src/donnees/synchro/hooks.ts`
- Modify : `src/main.tsx` (appel de `demarrerSynchroAutomatique()` au démarrage)
- Test : `src/donnees/synchro/planificateur.test.ts`, `src/donnees/synchro/hooks.test.tsx`

**Interfaces :**
- Produces (`planificateur.ts`) :
  - `DELAI_ANTI_REBOND_MS`, `INTERVALLE_SYNCHRO_MS` ;
  - `demarrerSynchroAutomatique(options?: { synchroniser?: () => Promise<unknown> }): () => void` ;
  - `demanderSynchro(): Promise<ResultatSynchro | null>` ;
  - `abonnerExecution(rappel: (e: { enCours: boolean; erreur: string | null; recus: number; envoyes: number }) => void): () => void`. `recus` et `envoyes` sont relayés depuis `progression`.
  - Comportement :
    - déclencheurs de la contrainte globale ; une écriture compte si l'outbox est non vide après un `Dexie.on('storagemutated')` sur `outbox` (les suppressions faites par le moteur ne relancent pas de cycle quand l'outbox est vide) ;
    - un seul cycle à la fois : drapeau en mémoire et `navigator.locks.request('compta-transfert-synchro', { ifAvailable: true }, …)` quand l'API existe ;
    - aucun cycle si l'état est inactif, si le raccordement n'est pas `'fait'` ou si l'appareil est hors ligne.
- Produces (`hooks.ts`) :
  - `type StatutSynchro = 'desactivee' | 'raccordement' | 'en_cours' | 'a_jour' | 'en_attente' | 'hors_ligne' | 'reconnexion' | 'erreur'` ;
  - `interface VueSynchro { statut: StatutSynchro; enAttente: number; derniereSynchroLe: string | null; erreur: string | null; ignores: number }` ;
  - `useSynchro(): VueSynchro` : `useLiveQuery` sur l'état et `db.outbox.count()`, `useEnLigne`, `abonnerExecution`.

- [ ] **Step 1 : écrire les tests qui échouent** (timers simulés)

```ts
it('anti-rebond : trois écritures rapprochées → un seul cycle après 3 s', async () => { … });
it('deux demandes simultanées (deux onglets simulés) → un seul cycle', async () => { … }); // Review Focus 3
it('retour au premier plan déclenche un cycle ; hors ligne, aucun', async () => { … });
it('toutes les 5 min seulement si visible', async () => { … });
it('useSynchro : desactivee, en_attente (n), reconnexion après non_connecte', async () => { … });
```

- [ ] **Step 2 : lancer et voir échouer.**
- [ ] **Step 3 : implémenter.**
- [ ] **Step 4 : `npm run verifier`**, vert.
- [ ] **Step 5 : commit**, message `Synchro 10 : planificateur et état de synchro`.

---

### Task 11 : Parcours du compte (création, connexion, raccordement, secours)

**Files :**
- Create : `src/donnees/synchro/compte.ts`
- Test : `src/donnees/synchro/compte.test.ts`

**Interfaces :**
- Consumes : tasks 2, 3, 8 et 9 ; `creerInstantane('avant-restauration')`.
- Produces :
  - `aDesDonneesMetier(): Promise<boolean>` : au moins un enregistrement dans `TABLES_METIER_SYNCHRO` ;
  - `contientDemo(): Promise<boolean>` : au moins un enregistrement `demo` ;
  - `creerCompteSynchro(p: { codeInscription: string; motDePasse: string; nomAppareil: string }): Promise<{ codeSecours: string }>`. Étapes : sel 16 octets, `ITERATIONS_SYNCHRO`, clés, clé de données, emballage, code de secours ; puis `creerCompte`, `enregistrerCleDonnees`, état `{actif:true, generation, curseur:0, raccordement:'fait'}`, `remplirOutboxComplete` et `synchroniser()` (une erreur réseau à cette étape ne fait pas échouer la création) ;
  - `connecterAppareil(p: { motDePasse: string; nomAppareil: string }): Promise<{ raccordementRequis: boolean }>` : si des données métier existent, raccordement `'premier'` ; sinon `'fait'` et `synchroniser()` ;
  - `choisirRaccordement(choix: 'fusionner' | 'remplacer'): Promise<void>` ;
  - `deconnecterAppareil(): Promise<void>` : erreurs réseau ignorées, puis `oublierSynchroLocale` ;
  - `changerMotDePasseSynchro(ancien: string, nouveau: string): Promise<void>` ;
  - `reinitialiserMotDePasse(codeSecours: string, nouveau: string): Promise<void>` : exige la clé de données locale, sinon `ErreurMetier` « Aucun appareil connecté : utilisez la remise à zéro du compte. » ;
  - `remettreCompteAZero(codeSecours: string): Promise<void>`.
- Règles de `choisirRaccordement` :

| raccordement | fusionner | remplacer |
|---|---|---|
| `'premier'` | `remplirOutboxComplete()`, raccordement `'fait'`, `synchroniser()` | `creerInstantane('avant-restauration')`, vider `TABLES_METIER_SYNCHRO` et l'outbox (sauf les entrées `audit`), `remplirOutboxAudit()`, raccordement `'fait'`, `synchroniser()` |
| `'generation'` | lire les enregistrements en attente (clés de l'outbox → valeurs locales), vider les tables métier et `revisionsSynchro`, génération = `etatCompte().generation`, curseur 0, réécrire ces enregistrements, garder leurs entrées d'outbox, `remplirOutboxAudit()`, raccordement `'fait'`, `synchroniser()` | instantané, vider les tables métier, l'outbox (sauf `audit`) et `revisionsSynchro`, génération mise à jour, curseur 0, `remplirOutboxAudit()`, raccordement `'fait'`, `synchroniser()` |

  Le journal d'audit local n'est jamais vidé. Les paramètres locaux restent en place.

- [ ] **Step 1 : écrire les tests qui échouent**
  - Création : le code de secours respecte le format, et l'appareil B se connecte avec le mot de passe.
  - Mauvais mot de passe → `ErreurApi` `identifiants_invalides`.
  - B possède des données → `raccordementRequis` ; « fusionner » donne l'union, « remplacer » donne exactement les données de A, et un instantané est créé.
  - Changement de mot de passe : l'ancien est refusé, le nouveau fonctionne sur B.
  - Secours depuis A (clé présente) avec un nouveau mot de passe : B se reconnecte et retrouve toutes les données (rien n'est rechiffré).
  - Remise à zéro, nouveau compte, puis A « fusionner » : tout est renvoyé.
- [ ] **Step 2 : lancer et voir échouer.**
- [ ] **Step 3 : implémenter.**
- [ ] **Step 4 : `npm run verifier`**, vert.
- [ ] **Step 5 : commit**, message `Synchro 11 : parcours du compte`.

---

### Task 12 : Interface — Paramètres › Synchronisation et indicateur d'en-tête

**Files :**
- Create : `src/pages/Parametres/SectionSynchronisation.tsx`, `src/pages/Parametres/DialoguesSynchro.tsx`, `src/coquille/IndicateurSynchro.tsx`
- Modify :
  - `src/pages/Parametres/commun.tsx` : `SECTIONS` reçoit `{ id: 'synchronisation', libelle: 'Synchronisation' }` après `'sauvegarde'` ;
  - `src/pages/Parametres/index.tsx` ;
  - `src/coquille/Coquille.tsx` : indicateur placé à côté du badge En ligne / Hors ligne.
- Test : `src/pages/Parametres/SectionSynchronisation.test.tsx`, `src/coquille/IndicateurSynchro.test.tsx`

**Interfaces :**
- Consumes : `useSynchro` et `demanderSynchro` (task 10) ; fonctions de `compte.ts` (task 11) ; `clientApi().appareils()`, `revoquerAppareil()`, `espace()` ; composants `ui/` existants (`Dialogue`, `Bouton`, `Champ`, `useActionUnique` pour chaque action qui écrit).

Textes fixés (exacts) :

| Élément | Texte |
|---|---|
| Statut `desactivee` | « Synchronisation désactivée : les données restent sur cet appareil. » |
| Statut `a_jour` | « À jour — dernière synchronisation {date et heure}. » |
| Statut `en_attente` | « {n} modification(s) en attente d’envoi. » |
| Statut `hors_ligne` | « Hors ligne : les modifications seront envoyées au retour de la connexion. » |
| Statut `reconnexion` | « Reconnectez cet appareil : la session a expiré ou a été révoquée. » |
| Statut `raccordement` | « Choisissez comment raccorder cet appareil. » |
| Statut `erreur` | « Erreur de synchronisation : {message}. » |
| Boutons | « Créer le compte de synchronisation » · « Connecter cet appareil » · « Synchroniser maintenant » · « Changer le mot de passe » · « Mot de passe oublié » · « Déconnecter cet appareil » · « Remettre le compte en ligne à zéro » |
| Code de secours | « Notez ce code de secours sur papier et gardez-le en lieu sûr. Il ne sera plus jamais affiché. Sans lui, un mot de passe oublié ne peut pas être récupéré. » Case « J’ai noté mon code de secours » obligatoire avant de fermer. |
| Raccordement | « Cet appareil contient déjà des données. » · « Fusionner avec le compte » (« Les données de cet appareil sont ajoutées à celles du compte. ») · « Remplacer par les données du compte » (« Les données de cet appareil sont remplacées ; une copie de sécurité locale est créée avant. ») |
| Raccordement avec démo | « Cet appareil contient des données de démonstration : retirez-les d’abord (Paramètres › Démonstration) ou choisissez « Remplacer ». » Le bouton « Fusionner » est désactivé. |
| Après une restauration ailleurs | « Vos données ont été restaurées depuis un autre appareil. » avec les mêmes deux choix. |
| Mot de passe | Champ saisi deux fois, ≥ 12 caractères, indicateur de robustesse existant de la sauvegarde chiffrée. « Sans ce mot de passe ni le code de secours, la copie en ligne est irrécupérable. » |
| Espace | « Espace utilisé : {x} Mo sur 512 Mo. » Alerte (`Badge` attention) au-delà de 80 %. |
| Indicateur (texte accessible) | « Synchronisé » · « Modifications en attente » · « Synchronisation en cours » · « Action requise : synchronisation » · « Erreur de synchronisation ». Masqué si la synchro est désactivée. Lien vers `/parametres#synchronisation`. |

- Liste des appareils : nom, date de dernière activité, « (cet appareil) » pour l'appareil courant, bouton « Révoquer » avec confirmation (`ConfirmerDialogue`).
- Temporisation : afficher « Trop d’essais : réessayez dans {formaterDuree(ms)}. » en réutilisant `formaterDuree` de `src/securite/verrouillage.ts`.
- Pendant un cycle (`en_cours`) avec `recus > 0` : barre de progression indéterminée et texte « Réception des données… {recus} élément(s) reçu(s). »

- [ ] **Step 1 : écrire les tests qui échouent** (Testing Library, `creerServeurDeTest` + `definirClientApi`)
  - Créer le compte → le code de secours s'affiche, et « Fermer » reste désactivé tant que la case n'est pas cochée.
  - Connexion sur une base non vide → le dialogue de raccordement s'ouvre, et « Fusionner » est désactivé si la démo est présente.
  - Statut `reconnexion` → le texte exact s'affiche et le bouton « Connecter cet appareil » est proposé (Review Focus 4).
  - L'indicateur est absent quand la synchro est désactivée, et porte le texte accessible attendu pour chaque statut.
  - Un double clic sur « Synchroniser maintenant » ne lance qu'un cycle.
- [ ] **Step 2 : lancer et voir échouer.**
- [ ] **Step 3 : implémenter.**
- [ ] **Step 4 : `npm run verifier`**, vert.
- [ ] **Step 5 : commit**, message `Synchro 12 : écran Synchronisation et indicateur`.

---

### Task 13 : Restauration d'une sauvegarde sur un appareil synchronisé

**Files :**
- Modify : `src/sauvegarde/restauration.ts`, `src/pages/Parametres/DialogueRestauration.tsx`
- Test : `src/sauvegarde/restaurationSynchro.test.ts`

**Interfaces :**
- Consumes : `lireEtatSynchro`, `synchroniser`, `clientApi().restaurationCompte`, `remplirOutboxComplete`, `remplirOutboxAudit` ; `cleRevision` et `db.revisionsSynchro`.
- Comportement de `restaurerSauvegarde` (et donc de `restaurerInstantane`) quand la synchro est active :
  1. **Avant toute modification locale** : `synchroniser()`. Un échec réseau lève `ErreurMetier` « Connectez-vous à Internet : la restauration doit être transmise à vos autres appareils. » et rien n'est modifié.
  2. Restauration locale existante, inchangée.
  3. `restaurationCompte(generation)`, puis `revisionsSynchro` vidée, nouvelle génération écrite, `remplirOutboxComplete()`, `remplirOutboxAudit()` et `synchroniser()`.
- `DialogueRestauration` affiche en plus « Tous vos appareils reviendront à cet état. » quand la synchro est active.

- [ ] **Step 1 : écrire les tests qui échouent**
  - Après une restauration sur A, B (génération ancienne) reçoit `ErreurGenerationPerimee`.
  - B « remplacer » → B contient exactement la sauvegarde.
  - B « fusionner » avec une opération saisie hors ligne avant la restauration → cette opération seule s'ajoute à la sauvegarde ; les enregistrements absents de la sauvegarde ont disparu de B.
  - Hors ligne → refus et aucune donnée locale modifiée.
- [ ] **Step 2 : lancer et voir échouer.**
- [ ] **Step 3 : implémenter.**
- [ ] **Step 4 : `npm run verifier`**, vert.
- [ ] **Step 5 : commit**, message `Synchro 13 : restauration propagée à tous les appareils`.

---

### Task 14 : E2E de synchronisation (deux navigateurs)

**Files :**
- Create : `playwright.synchro.config.ts`, `e2e/synchro.spec.ts`
- Modify : `package.json` (script `"e2e:synchro": "playwright test -c playwright.synchro.config.ts"`) ; `tsconfig.node.json` (inclure la nouvelle configuration).

**Interfaces :**
- `webServer` : `npm run build && SYNCHRO_CODE_INSCRIPTION=e2e-code npx tsx scripts/serveur-local.ts --port 4174`, `url: 'http://localhost:4174/api/sante'`, projet Chromium PC 1280 px.

- [ ] **Step 1 : écrire le test.**
  - Contexte A : Paramètres › Synchronisation › créer le compte (`e2e-code`, mot de passe de 16 caractères), cocher le code de secours, puis saisir une opération WU de 100,00 €.
  - Contexte B : connecter l'appareil → l'opération apparaît dans Opérations.
  - B se met hors ligne (`context.setOffline(true)`), saisit un dépôt, puis revient en ligne. A clique « Synchroniser maintenant » → le dépôt apparaît chez A.
  - Analyse axe de la section Synchronisation : aucune violation serious ou critical.
- [ ] **Step 2 : lancer.**
  - Run : `npm run e2e:synchro -- --trace off`. Attendu : PASS.
  - Puis `npm run e2e -- --trace off` : les 110 E2E existants restent verts.
- [ ] **Step 3 : commit**, message `Synchro 14 : E2E deux appareils`.

---

### Task 15 : Documentation et décision

**Files :**
- Modify :
  - `README.md` : la promesse devient « Sans synchronisation, toutes les données restent sur l'appareil ; avec la synchronisation, elles sont envoyées uniquement chiffrées (Netlify et Neon ne peuvent pas les lire). » ; section d'utilisation « Utiliser plusieurs appareils » ;
  - `docs/SECURITE.md` : §1, modèle de menace serveur, clés, sessions, CSRF, temporisation globale (risque de blocage volontaire de 15 min au plus, accepté), code de secours ; §7 remplacé par ce qui est implémenté ;
  - `docs/DEPLOIEMENT.md` : nouvelle section Netlify + Neon (variables, `netlify.toml`, région, vérifications) ;
  - `docs/ARCHITECTURE.md` : moteur de synchro, protocole, serveur ;
  - `DECISIONS.md` : **D‑20 — Synchronisation multi-appareils chiffrée (Netlify + Neon)**, qui résume la spec et les choix de ce plan (PBKDF2 côté serveur, une seule fonction `/api/*`, clé de données brute stockée localement) ;
  - `PLAN.md` : lot 5.

- [ ] **Step 1 : rédiger.**
- [ ] **Step 2 : `npm run verifier`**, vert.
- [ ] **Step 3 : commit**, message `Synchro 15 : documentation et décision D-20`.

---

### Task 16 : Mise en ligne (Neon + Netlify)

Opérations réelles avec les accès du propriétaire. Ne jamais afficher `DATABASE_URL` ni un jeton. Le code d'inscription n'est donné qu'au propriétaire, dans la réponse finale.

- [ ] **Step 1 : demander les accès** avec l'outil `request_credential`, jamais dans le chat :
  - hôte `api.netlify.com` (bearer, « Jeton d'accès Netlify ») ;
  - hôte `console.neon.tech` (bearer, « Clé d'API Neon »).
  - Les outils reçoivent un jeton factice, que le proxy remplace par le vrai.
- [ ] **Step 2 : créer le projet Neon.**
  - `POST https://console.neon.tech/api/v2/projects` avec `{"project":{"name":"compta-transfert","region_id":"aws-eu-central-1","pg_version":17}}`.
  - Extraire `connection_uris[0].connection_uri` avec `jq` dans un fichier du dossier de travail temporaire (permissions 600), jamais affiché.
- [ ] **Step 3 : créer le site Netlify** (`POST https://api.netlify.com/api/v1/sites`, nom `compta-transfert-<suffixe aléatoire>`) et poser les variables d'environnement.
  - Variables : `DATABASE_URL` (secrète, portée functions) et `SYNCHRO_CODE_INSCRIPTION`, générée par `openssl rand -base64 18 | tr -d '/+='`.
  - API : `POST /api/v1/accounts/{slug}/env?site_id=…`, après `GET /api/v1/accounts`.
  - Choisir la région des fonctions `eu-central-1` si l'offre le permet. Sinon, la garder et le noter.
- [ ] **Step 4 : vérifier avant déploiement.**
  - Run : `npm run verifier && npm run e2e -- --trace off && npm run e2e:synchro -- --trace off`.
  - Attendu : tout vert.
- [ ] **Step 5 : déployer.**
  - Run : `NETLIFY_AUTH_TOKEN=factice npx netlify-cli@27.22.0 deploy --build --prod --site <site_id>`.
  - Attendu : URL de production affichée.
- [ ] **Step 6 : vérifier en ligne.**
  - Si le proxy refuse l'hôte `<site>.netlify.app`, proposer via les outils d'environnement un environnement personnel pour ce dépôt, avec cet hôte exact.
  - `curl -sI https://<site>.netlify.app/` doit montrer la CSP, `nosniff`, `X-Frame-Options` et le `Cache-Control` de `docs/DEPLOIEMENT.md`.
  - `curl -s https://<site>.netlify.app/api/sante` doit renvoyer `{"ok":true}`, et `curl -s https://<site>.netlify.app/api/compte` doit renvoyer `{"existe":false}`. Ce second appel prouve que Neon est joignable et que les migrations sont passées.
  - Playwright sur l'URL de production : manifeste valide et service worker actif.
- [ ] **Step 7 : documenter l'adresse** dans `docs/DEPLOIEMENT.md` (sans aucun secret), puis commit et push.
  - Commit : `Mise en ligne : site Netlify et base Neon`.
  - Remettre au propriétaire :
    - l'URL ;
    - le code d'inscription (usage unique) ;
    - le pas-à-pas : créer le compte sur le PC, noter le code de secours, puis connecter le téléphone ;
    - l'option de relier le dépôt GitHub à Netlify pour les déploiements automatiques.
