# Mise en ligne et synchronisation multi-appareils (Netlify + Neon) — conception

Date : 2026-12-02 · Statut : approuvé par le propriétaire (2026-12-02)

## 1. Intention

Le propriétaire de l'épicerie est **la seule personne** à utiliser Compta-Transfert, mais il le fait sur **plusieurs appareils** : un PC (comptoir) et un téléphone. Aujourd'hui chaque appareil a sa propre base IndexedDB, isolée : une opération saisie sur le téléphone n'apparaît pas sur le PC. Il veut **retrouver les mêmes données sur tous ses appareils**, l'application étant **publiée en ligne** (Netlify) avec une base **Neon** (PostgreSQL) côté serveur.

Il n'y a jamais deux saisies simultanées (une seule personne), mais un appareil peut avoir travaillé **hors ligne** avant de se reconnecter.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
1. Site publié en HTTPS sur Netlify (sous-domaine `*.netlify.app`), installable comme aujourd'hui.
2. Les données (opérations, dépôts, justificatifs, journées, imports, profils d'import, journal d'audit, réglages de calcul) sont **les mêmes sur tous les appareils connectés au compte** : l'appareil qui saisit envoie en quelques secondes, et l'autre appareil se met à jour dès qu'on l'ouvre ou qu'on revient dessus (§6.4).
3. L'application reste **hors ligne d'abord** : chaque appareil garde sa copie locale complète et se synchronise dès que la connexion revient.
4. **Chiffrement de bout en bout** : Netlify et Neon ne voient que des données chiffrées.
5. Synchronisation **facultative** : sans compte, l'application fonctionne exactement comme aujourd'hui.

**Non-objectifs**
- Plusieurs utilisateurs, rôles, partage avec un comptable.
- Consultation ou rapports côté serveur ; lecture des données dans la console Neon.
- Collaboration en temps réel, notifications push, synchronisation quand l'application est fermée.
- Domaine personnalisé (possible plus tard, voir §9).

**Anti-objectifs** (échec même si « ça marche »)
- Une saisie bloquée ou ralentie parce qu'Internet ou le serveur est indisponible.
- Une donnée métier lisible en clair par Netlify, Neon ou quiconque accède à la base.
- Une perte de donnée **silencieuse** lors d'un conflit (toute version écartée doit rester traçable).
- Une dégradation des performances mesurées (`docs/PERFORMANCE.md`, 50 000 opérations).
- Un compte « revendiqué » par un tiers qui tomberait sur l'adresse du site avant le propriétaire.

## 3. Contraintes et existant

- PWA React + Dexie, **100 % statique** aujourd'hui ; règle de couches `pages → ui/donnees/domaine`, `donnees → domaine`, `domaine → rien` (`docs/ARCHITECTURE.md`).
- Chaque écriture métier passe par un repository : une transaction Dexie = enregistrement + audit + entrée d'**outbox** (`src/donnees/commun.ts`, `ecrireOutbox`). L'outbox (`entite`, `entiteId`, `action` `upsert|delete`, `horodatage`, `version`) n'a **aucun consommateur** et s'accumule depuis l'origine.
- Chaque enregistrement porte `id` (UUID), `creeLe`, `modifieLe`, `creePar`, `modifiePar` (= nom du poste), `version`, `supprimeLe`. Exceptions : `journees` a pour clé `jour` (`YYYY-MM-DD`) et `parametres` est un singleton (clé `'parametres'`) — **deux appareils peuvent créer indépendamment le même `jour` ou modifier les mêmes paramètres**.
- Des suppressions physiques existent (brouillon d'opération, profil d'import, justificatif, dépôt, retrait des données de démo) : elles doivent se propager.
- Les calculs lisent `cacheCalcul.ts`, invalidé par l'événement Dexie `storagemutated` : des écritures distantes appliquées via Dexie le déclenchent naturellement.
- Le service worker exclut déjà `/api/` du repli de navigation (`pwa.config.ts`). La CSP `connect-src 'self'` autorise une API **sur la même origine** : servir l'API sous `/api/*` du même site évite tout changement de CSP et de CORS.
- Chiffrement existant réutilisable : AES-GCM 256 + PBKDF2-SHA-256 310 000 itérations (`src/securite/chiffrement.ts`).
- Fonctions Netlify : corps de requête limité (~6 Mo) ; justificatifs jusqu'à 10 Mo.
- **Offres gratuites** de Netlify et Neon visées. Le stockage gratuit de Neon est de l'ordre de 0,5 Go. Les justificatifs seront des **scans d'environ 50 Ko**, une vingtaine par mois (≈ 1 Mo/mois), plus les données métier (quelques Ko par enregistrement chiffré) : le quota n'est pas un risque à moyen terme. Aucun redimensionnement d'image n'est prévu.
- **Hypothèse** *(choix de l'assistant, à corriger si besoin)* : l'application n'est pas encore utilisée avec de vraies données sur deux appareils séparés. Un seul appareil (ou aucun) a des données au moment d'activer la synchro, donc **pas d'étape de rapprochement** des doublons ni des clôtures divergentes au premier jour. Le choix « Fusionner / Remplacer » (§6.7) reste là par sécurité.

## 4. Approches envisagées

| | Approche | Atouts | Limites | Décision |
|---|---|---|---|---|
| **A** | **Coffre chiffré** : chaque appareil chiffre chaque enregistrement avant envoi ; Neon stocke des paquets opaques (table, identifiant, révision, contenu chiffré). Serveur générique : compte, envoi, réception. | Promesse de confidentialité tenue ; serveur petit et indépendant du schéma métier ; réutilise le chiffrement existant. | Mot de passe oublié ⇒ copie en ligne inutilisable (les appareils gardent leurs données et peuvent tout renvoyer) ; aucune lecture côté serveur ; conflits résolus côté appareil. | **Retenue par le propriétaire** |
| B | Tables lisibles dans Neon (miroir des tables Dexie), validation Zod côté serveur. | Données explorables, reporting futur possible. | Le serveur voit tout en clair (contredit la promesse actuelle) ; beaucoup plus de code serveur, à faire évoluer à chaque changement de schéma. | Écartée |
| C | Neon comme base unique, application en ligne seulement. | Pas de synchronisation à écrire. | Abandonne le hors-ligne : une coupure Internet bloque la caisse. | Écartée (anti-objectif) |

## 5. Décisions prises avec le propriétaire

- **Approche A** (coffre chiffré de bout en bout).
- **Un seul compte**, utilisé par une seule personne sur plusieurs appareils.
- **Conflits : la modification la plus récente l'emporte**, la version écartée est conservée dans le journal d'audit.
- **Hébergement Netlify**, base **Neon** (choix de l'assistant, accepté : `_headers`/`_redirects` déjà au format Netlify).

## 6. Conception

### 6.1 Vue d'ensemble

```
 Appareil (PWA)                                   Netlify                      Neon (Postgres)
 ┌─────────────────────────────┐   HTTPS /api/*   ┌──────────────────┐  SQL   ┌──────────────────┐
 │ Dexie (copie locale complète)│ ───────────────▶ │ Fonctions (TS)   │ ─────▶ │ compte, sessions │
 │ outbox → moteur de synchro   │ ◀─────────────── │ auth · push/pull │        │ enregistrements  │
 │ chiffrement / déchiffrement  │  paquets chiffrés│ (aucune clé)     │        │ morceaux_pieces  │
 └─────────────────────────────┘                  └──────────────────┘        └──────────────────┘
```

Le site statique et les fonctions sont servis par le **même site Netlify** (même origine).

### 6.2 Clés et compte

- **Mot de passe unique** du compte de synchronisation (≥ 12 caractères, saisi deux fois, indicateur de robustesse, avertissement « irrécupérable »).
- Dérivation côté appareil : `PBKDF2-SHA-256(mot de passe, sel du compte)` → clé maître → **HKDF** en deux clés :
  - **clé de connexion** : envoyée au serveur, qui n'en stocke qu'un hachage lent (scrypt via `node:crypto`) ;
  - **clé d'emballage** : ne quitte jamais l'appareil.
- **Clé de données** (AES-GCM 256) **aléatoire**, générée à la création du compte, stockée sur le serveur **emballée** par la clé d'emballage. Changer de mot de passe = ré-emballer la clé de données, sans rechiffrer les enregistrements.
- Sur un appareil connecté, la clé de données est conservée dans IndexedDB, ce qui permet de synchroniser sans ressaisir le mot de passe. « Déconnecter cet appareil » l'efface. *(Choix de l'assistant)* : la clé est **extractible**, pour qu'un appareil connecté puisse la ré-emballer lors d'une réinitialisation du mot de passe. *(Mise en œuvre, voir D‑20 et SECURITE §7.1 : ce sont les octets bruts de la clé qui sont conservés dans IndexedDB pour pouvoir la ré-emballer ; la `CryptoKey` utilisée pour chiffrer est non extractible. L'analyse de risque est inchangée.)* Le risque supplémentaire est nul en pratique : un script capable de lire cette clé lirait de toute façon les données en clair dans IndexedDB.
- **Création du compte protégée** par un **code d'inscription** (variable d'environnement Netlify `SYNCHRO_CODE_INSCRIPTION`, aléatoire, généré au déploiement et communiqué au propriétaire). Une fois le compte créé, toute nouvelle création est refusée et ce code ne sert plus à rien.
- **Code de secours** *(choix de l'assistant)* : à la création du compte, l'application génère un code de secours aléatoire et l'affiche **une seule fois**, à noter sur papier. Le serveur n'en garde qu'un hachage lent. Il ne passe jamais par le chat ni par la configuration.
- **Mot de passe oublié** *(choix de l'assistant)* :
  - *Un appareil est encore connecté* : code de secours + nouveau mot de passe, sur cet appareil. Il ré-emballe la clé de données sous le nouveau mot de passe. Rien n'est rechiffré, aucune donnée n'est perdue, et les autres appareils se reconnectent avec le nouveau mot de passe.
  - *Plus aucun appareil connecté* : le code de secours autorise une **remise à zéro du compte en ligne** (effacement côté serveur). On crée un nouveau compte, puis un appareil qui a encore ses données locales renvoie tout (choix « Fusionner »).
  - Un cookie de session volé ne suffit jamais : réinitialisation et remise à zéro exigent le code de secours. Ces actions sont soumises à la même temporisation que la connexion.
- **Sessions** : jeton aléatoire en cookie `HttpOnly; Secure; SameSite=Strict`, longue durée (90 jours glissants, appareil personnel), haché en base ; liste des appareils connectés avec révocation. Anti-CSRF : en-tête personnalisé obligatoire + contrôle de `Origin` sur toute requête qui modifie.
- **Connexion** : temporisation progressive après échecs (même logique que le PIN), comptée côté serveur.
- Le **PIN reste local** à chaque appareil (verrou d'usage) et n'est jamais synchronisé.

### 6.3 Ce qui est synchronisé

| Table locale | Synchronisée | Particularité |
|---|---|---|
| `operations`, `depots`, `importLots`, `profilsImport` | oui | clé UUID ; la plus récente gagne |
| `piecesJointes` | oui | contenu binaire découpé en morceaux (§6.5) |
| `journees` | oui | clé `jour` partagée entre appareils : **fusion** (§6.6) |
| `audit` | oui, **ajout seul** | jamais de conflit (identifiants uniques) ; jamais modifié ni supprimé |
| `parametres` | **partiellement** | synchronisés : règles de calcul, seuils, tolérance, fenêtre de doublon, devise, rappel de sauvegarde ; **locaux** : `nomPoste`, `verrouillage` (PIN), `derniereSauvegardeLe` |
| `instantanes`, `outbox` | non | propres à l'appareil |

### 6.4 Protocole

**Côté serveur**, table `enregistrements` : `(table, id)` clé primaire, `rev` (bigint, croissant global), `supprime` (booléen, pierre tombale), `contenu` (bytea chiffré), `maj_le` (horodatage serveur), `appareil` (session émettrice). Le serveur n'interprète jamais `contenu`.

**Chiffrement d'un enregistrement** : JSON → compression gzip (`CompressionStream`) → AES-GCM avec la clé de données, IV aléatoire, `table` + `id` en données additionnelles (un paquet ne peut pas être déplacé vers un autre enregistrement).

**Réception (pull)** : `GET /api/synchro?depuis=<rev>` renvoie les enregistrements de `rev > depuis`, par lots ordonnés. L'appareil déchiffre et applique dans une transaction Dexie **sans écrire d'outbox** (pas d'écho) et sans audit supplémentaire (l'audit de l'autre appareil arrive lui-même par la synchro). Il mémorise le curseur et la `rev` connue de chaque enregistrement.

**Envoi (push)** : `POST /api/synchro` avec des changements `{table, id, revBase, supprime, contenu}` issus de l'outbox (dédoublonnés par enregistrement, état actuel relu dans Dexie). Le serveur accepte si `revBase` = `rev` courante (nouvelle `rev` renvoyée), sinon renvoie la version serveur (conflit). Les envois sont sérialisés côté serveur (verrou consultatif Postgres) pour que les `rev` soient validées dans l'ordre et qu'un pull ne saute jamais une révision. Lots dimensionnés pour rester sous la limite de corps des fonctions. Les entrées d'outbox envoyées avec succès sont supprimées.

**Ordre d'un cycle** : pull, puis push, puis pull si le push a révélé des conflits.

**Conflit** (rare, une seule personne) : l'appareil déchiffre la version serveur, compare `modifieLe` (puis `version`, puis identifiant d'appareil pour départager). Si la version serveur gagne, elle est appliquée localement ; sinon l'appareil renvoie la sienne avec la nouvelle `revBase`. Dans les deux cas, une entrée d'audit **`conflit_synchro`** conserve la version écartée (`avant`) et la version retenue (`apres`).

**Déclencheurs** *(choix de l'assistant, pour ménager le temps de calcul de Neon)* :
- démarrage ;
- retour au premier plan de l'application (`visibilitychange`, `focus`). C'est le cas courant : on prend le téléphone après avoir saisi sur le PC ;
- retour en ligne (`online`) ;
- quelques secondes après chaque écriture locale (anti-rebond) ;
- toutes les 5 minutes tant que l'application est visible ;
- bouton « Synchroniser maintenant ».

Pas d'interrogation toutes les 60 s : un PC resté ouvert toute la journée garderait la base Neon éveillée en permanence. Jamais de blocage de l'interface : la synchro tourne en tâche de fond, ses erreurs sont affichées sans interrompre la saisie.

### 6.5 Justificatifs (pièces jointes)

Contenu binaire chiffré puis découpé en morceaux de ≤ 1 Mo (table `morceaux_pieces`), l'enregistrement `piecesJointes` portant les métadonnées et le nombre de morceaux. Un appareil télécharge les morceaux à la réception des métadonnées. Stockage dans Neon (une seule base, une seule source de vérité). Volume attendu : une vingtaine de scans de ~50 Ko par mois. L'écran Synchronisation affiche l'espace utilisé ; alerte au-delà de 80 % du quota de l'offre gratuite.

### 6.6 Journées (clé `jour`) et paramètres (singleton)

- **Journées** : ne jamais perdre un événement de clôture ou de réouverture. Fusion : `historique` = union des événements des deux versions (dédoublonnés, triés par date) ; `statut`, montants figés et balances constatées suivent l'événement le plus récent ; la version écartée va dans l'audit `conflit_synchro`.
- **Paramètres** : seuls les champs synchronisés (§6.3) sont envoyés ; la plus récente gagne sur ce sous-ensemble ; les champs locaux ne sont jamais écrasés.
- Une opération reçue d'un autre appareil sur une journée déjà clôturée localement est traitée comme une écriture antérieure à une clôture (D-19) : les montants figés ne changent pas et l'alerte existante la signale.

### 6.7 Premier raccordement d'un appareil

- **Premier appareil** (celui qui crée le compte) : envoi complet de toutes ses données (parcours des tables, pas seulement l'outbox), puis outbox vidée.
- **Appareil suivant** : s'il a déjà des données locales, choix explicite :
  - « **Fusionner** les données de cet appareil avec le compte » (union ; refus conseillé si l'appareil contient les données de démonstration) ;
  - « **Remplacer** les données de cet appareil par celles du compte » (instantané « avant restauration » créé d'abord).
- Barre de progression pour le premier téléchargement (justificatifs compris).

### 6.8 Restauration d'une sauvegarde sur un appareil synchronisé

*(Choix de l'assistant)* : restaurer une sauvegarde sur un appareil synchronisé fait revenir **tout le compte** exactement à cette sauvegarde.
- **Préalables :** il faut être en ligne et avoir fait un pull complet. Confirmation explicite : « Tous vos appareils reviendront à cet état. »
- **Côté serveur :** il tient un **numéro de génération** du compte, et la restauration l'incrémente. Les enregistrements de la sauvegarde sont envoyés avec la nouvelle génération ; tout ce qui n'en fait pas partie reçoit une pierre tombale côté serveur (le serveur connaît toutes les clés, l'appareil n'en a pas besoin).
- **Appareils sur une génération plus ancienne :** le serveur refuse leurs envois. Au prochain cycle, l'appareil propose « Remplacer » (instantané local d'abord) ou « Fusionner » ses modifications non envoyées. Une modification faite hors ligne ne peut donc pas écraser en silence les données restaurées.
- Le journal d'audit reste en ajout seul (fusion existante), et la restauration y est tracée.

### 6.9 Interface

- **Paramètres › Synchronisation** : état (désactivée / à jour / N changements en attente / hors ligne / erreur), date de la dernière synchro, « Créer le compte » (code d'inscription + mot de passe), « Connecter cet appareil », « Synchroniser maintenant », « Changer le mot de passe », appareils connectés (révocation), « Déconnecter cet appareil », espace utilisé.
- **Indicateur discret dans l'en-tête** (à jour / en attente / hors ligne / erreur), accessible (`aria-live` poli, texte lisible par les lecteurs d'écran).
- Textes en français, mêmes règles d'accessibilité que le reste (cibles ≥ 44 px, focus visible, mode sombre).

### 6.10 Serveur (Netlify Functions + Neon)

- Fonctions TypeScript (`netlify/functions/`), chemins `/api/compte/*`, `/api/session/*`, `/api/synchro`, `/api/pieces/*`.
- Pilote `@neondatabase/serverless` ; chaîne de connexion dans la variable d'environnement `DATABASE_URL` (secrète, jamais dans le dépôt).
- **Schéma créé et migré automatiquement** par les fonctions au démarrage (migrations versionnées idempotentes, sous verrou consultatif) : pas d'étape manuelle de migration.
- Validation stricte des entrées (Zod) : tailles maximales, noms de table dans une liste blanche, identifiants bornés.
- `netlify.toml` : commande de build, dossier `dist`, Node 22, dossier des fonctions. Vérifier que la règle SPA `/* /index.html 200` de `_redirects` ne masque pas `/api/*`.

### 6.11 Mise en ligne

1. Accès fournis par le propriétaire via le formulaire sécurisé de la session (jamais dans le chat) : **jeton d'accès Netlify** et **clé d'API Neon**.
2. Création du projet Neon (région UE, Francfort), récupération de la chaîne de connexion.
3. Création du site Netlify, variables d'environnement `DATABASE_URL` et `SYNCHRO_CODE_INSCRIPTION` ; région des fonctions en UE si l'offre le permet (sinon latence acceptée, les données étant chiffrées).
4. Build et déploiement de production depuis la session (`netlify deploy`), après `npm run verifier` et les E2E verts.
5. Vérifications : en-têtes (`curl -sI`), manifeste et service worker, création du compte, synchro entre deux navigateurs.
6. Optionnel, à la main du propriétaire : relier le dépôt GitHub au site Netlify pour un redéploiement automatique à chaque fusion.

Rappel : IndexedDB est liée à l'origine. Si le propriétaire utilise déjà l'application à une autre adresse, il exporte une sauvegarde et la restaure sur le nouveau site avant de créer le compte.

### 6.12 Documentation à mettre à jour

`README.md` (la promesse « aucune donnée n'est envoyée » devient « données envoyées uniquement chiffrées, si la synchronisation est activée »), `docs/SECURITE.md` (modèle de menace serveur, clés, sessions), `docs/DEPLOIEMENT.md` (Netlify + Neon), `docs/ARCHITECTURE.md` (moteur de synchro), nouvelle décision dans `DECISIONS.md`.

## 7. Tests attendus

- Unitaires : dérivation et emballage des clés, chiffrement d'enregistrement (données additionnelles), règles de conflit et de fusion (journées, paramètres), construction des lots d'envoi depuis l'outbox, application d'un pull sans écho.
- Fonctions serveur testées contre une base Postgres en mémoire ou locale (au choix du constructeur) : création de compte unique, code d'inscription, sessions, CSRF, temporisation, push/pull, conflits, ordre des révisions.
- Intégration : deux bases Dexie (deux « appareils ») contre un serveur de test — saisie hors ligne des deux côtés puis reconnexion, suppression propagée, clôture d'un jour sur un appareil pendant qu'une opération arrive de l'autre.
- E2E existants inchangés (synchro désactivée par défaut) + un parcours de synchro.
- Performance : la synchro ne dégrade pas les mesures de `docs/PERFORMANCE.md`.

## 8. Laissé au constructeur

Découpage des modules (respecter la règle de couches : moteur de synchro dans `donnees/`, primitives crypto dans `securite/`), forme exacte des routes et des réponses, taille des lots, nombre d'itérations PBKDF2 (≥ 310 000), paramètres scrypt, délais d'anti-rebond, outil de test Postgres, nom du site Netlify.

## 9. Évolutions possibles (hors périmètre)

Domaine personnalisé ; **archivage local des justificatifs en fin de mois** (souhaité par le propriétaire, « plus tard ») ; redimensionnement des photos avant envoi ; synchronisation en arrière-plan (Background Sync) ; export des données depuis le serveur.
