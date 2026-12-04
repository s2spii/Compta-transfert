# Sécurité et confidentialité

Ce document décrit ce que Compta-Transfert protège, comment, et ses limites. Il complète la décision D-12 de [`DECISIONS.md`](../DECISIONS.md). Code concerné : `src/securite/`, `src/sauvegarde/`, `src/pwa/`, `public/_headers`, et pour la synchronisation `src/donnees/synchro/`, `src/domaine/synchro.ts`, `serveur/`, `netlify/functions/api.mts`.

## 1. Principe : les données restent sur l'appareil, et si on le choisit, ne quittent l'appareil que chiffrées

- Les données (opérations, dépôts, journées, pièces jointes, journal d'audit, paramètres) sont enregistrées dans le navigateur de l'appareil (IndexedDB). **Sans synchronisation** (le comportement par défaut), c'est tout : aucun compte, aucun serveur applicatif, aucune télémétrie, aucune police ni script tiers.
- **Avec la synchronisation** (facultative, §7), chaque appareil envoie ses enregistrements à un serveur (Netlify + Neon) **après les avoir chiffrés** avec une clé qui ne quitte jamais les appareils. Le serveur et la base ne voient que des paquets opaques : **Netlify et Neon ne peuvent pas lire les données**. Il n'y a toujours ni télémétrie, ni service tiers.
- La politique de sécurité du contenu (CSP) n'autorise que l'origine de l'application (`'self'`) : l'API de synchronisation est servie par la même origine (`/api/*`), donc la CSP n'a pas changé.
- Sans synchronisation, le seul échange réseau est le téléchargement de l'application elle-même (et de ses mises à jour) depuis l'hébergement.
- Numéros de compte bancaire : seuls les 4 derniers caractères sont conservés (`•••• 1234`).

## 2. Modèle de menace (simple)

| Menace | Exemple | Protection | Résiduel |
|---|---|---|---|
| Curiosité au comptoir | Un employé ou un client consulte l'écran pendant une absence | Verrouillage par code PIN, automatique après inactivité, « Verrouiller maintenant » | Le PIN ne protège pas si la session de l'appareil est laissée ouverte à quelqu'un qui sait utiliser les outils de développement du navigateur |
| Devinette du PIN | Essais successifs sur l'écran de verrouillage, éventuellement dans plusieurs onglets à la fois | 5 essais, puis temporisation progressive (30 s, 1 min, 2 min… jusqu'à 15 min), **persistée** (survit au rechargement) ; chaque essai est **réservé avant la vérification** : une transaction vérifie la temporisation et compte l'essai (des essais simultanés au‑delà du seuil sont temporisés sans être vérifiés ; un essai interrompu reste compté, revue K) ; chaque essai et chaque échec sont tracés dans l'audit | — |
| Contournement par les Paramètres | Changer ou désactiver le PIN pour le découvrir | L'ancien PIN est exigé et ses échecs comptent dans la même temporisation | — |
| Perte ou vol de l'appareil | Le téléphone de la caisse est volé | Exporter des sauvegardes **chiffrées** et les garder ailleurs ; verrouiller la session du système (code de l'appareil) | Les données IndexedDB **ne sont pas chiffrées** par l'application : protégez l'appareil lui-même (chiffrement du disque, code de déverrouillage) |
| Fuite d'un fichier de sauvegarde | Clé USB perdue, fichier envoyé par erreur | Sauvegarde chiffrée AES-GCM 256 avec mot de passe | Une sauvegarde **non chiffrée** est lisible par quiconque l'obtient |
| Fichier de sauvegarde piégé | Restauration d'un fichier modifié (montants, jours, journal d'audit) | Validation Zod de chaque enregistrement (montants bornés), contrôle des compteurs (fichier tronqué), des versions, des identifiants en double, de la cohérence jour/date (refus) ; champs dérivés recalculés ; justificatifs limités à la liste blanche ; bornes sur les itérations PBKDF2 ; aperçu et confirmation avant remplacement ; instantané de sécurité avant toute restauration ; **journal d'audit local conservé** (fusion, la version locale l'emporte) ; empreinte SHA-256 du fichier tracée | Pas de signature : une sauvegarde **non chiffrée** modifiée habilement reste restaurable (voir §4) ; une archive ZIP très volumineuse peut saturer la mémoire du navigateur (aucune donnée n'est alors modifiée) |
| Justificatif piégé | Fichier SVG ou HTML contenant un script, joint à un dépôt ou glissé dans une sauvegarde | Liste blanche : JPEG, PNG, WebP, HEIC/HEIF, PDF (saisie, schéma, restauration) ; un fichier d'un autre type déjà en base n'est jamais ouvert ni affiché, seulement téléchargé comme fichier binaire | — |
| Injection de contenu (XSS) | Texte malveillant dans un champ ou un CSV | React échappe tout ; `dangerouslySetInnerHTML` interdit (ESLint) ; CSP sans script en ligne ; formules CSV neutralisées à l'export | — |
| Intégration dans un site tiers (clickjacking) | Page piégée affichant l'application dans un cadre | `frame-ancestors 'none'` et `X-Frame-Options: DENY` (en-têtes HTTP) | Dépend de l'hébergement : voir [`DEPLOIEMENT.md`](DEPLOIEMENT.md) |
| Lecture des données par l'hébergeur ou la base | Un accès à la console Neon, aux journaux Netlify ou à une copie de la base | Chiffrement de bout en bout : AES-GCM 256, clé de données aléatoire qui ne quitte jamais les appareils (le serveur ne reçoit que sa version emballée) ; données additionnelles `table/id` ; aucune donnée métier en clair côté serveur | Le serveur voit les **métadonnées** : noms de table, identifiants, tailles, dates et fréquence des envois, nombre d'appareils |
| Altération ou déplacement d'un paquet côté serveur | Un accès à la base remplace un paquet par un autre | AES-GCM authentifie le contenu et `table/id` : un paquet altéré ou déplacé est refusé au déchiffrement | Le serveur peut **supprimer** ou **rejouer une ancienne version** d'un paquet (pas de signature d'ensemble) ; il peut aussi refuser de répondre |
| Devinette du mot de passe du compte | Essais répétés sur `/api/session` | Temporisation **côté serveur**, mêmes paliers que le PIN (5 essais, puis 30 s doublées jusqu'à 15 min), persistée et sérialisée par verrou consultatif ; secrets hachés lentement côté serveur ; mot de passe d'au moins 12 caractères | Un **tiers peut maintenir la connexion (et le code de secours) bloquée**, 15 minutes au plus par fenêtre : risque accepté, l'unique compte étant visé de toute façon. Les appareils déjà connectés continuent de synchroniser (leur session n'est pas concernée) |
| Fuite de la base Neon | Copie de la base | Le serveur ne stocke que des hachages lents (PBKDF2, 100 000 itérations) de la clé de connexion et du code de secours, le hachage SHA-256 des jetons de session et la clé de données **emballée** | Une attaque par dictionnaire hors ligne sur la clé emballée reste possible : la robustesse du mot de passe compte. Mot de passe de 12 caractères au minimum |
| Création du compte par un tiers | Quelqu'un tombe sur l'adresse du site avant le propriétaire | Code d'inscription (`SYNCHRO_CODE_INSCRIPTION`, variable d'environnement Netlify), comparé en temps constant ; un seul compte possible (`id = 1`) ; une fois créé, toute création est refusée | Le code est à garder secret jusqu'à la création du compte |
| Vol d'un cookie de session | Session volée sur un appareil | Cookie `HttpOnly; Secure; SameSite=Strict`, jeton aléatoire de 256 bits haché en base ; liste des appareils connectés avec **révocation** ; changement de mot de passe, réinitialisation et remise à zéro exigent le mot de passe actuel ou le **code de secours** (un cookie seul ne suffit jamais) | Une session volée peut lire et envoyer des paquets, mais pas les déchiffrer sans la clé de données |
| Requête forgée depuis un autre site (CSRF) | Page tierce qui déclenche une requête vers `/api` | `SameSite=Strict`, en-tête personnalisé obligatoire `X-Compta-Transfert: 1` et contrôle de `Origin` sur toute méthode autre que GET/HEAD (`Origin` absente ou « null » acceptée seulement avec `Sec-Fetch-Site: same-origin`) ; `/api` ouvert à aucune autre origine (pas de CORS) | — |
| Serveur falsifié ou usurpé | Réponse d'un faux serveur qui impose une dérivation faible | L'appareil refuse tout nombre d'itérations imposé par le serveur inférieur à 310 000, avant toute dérivation | La première connexion fait confiance à l'adresse (HTTPS) du site |
| Donnée distante illisible ou piégée | Version plus récente de l'application, ou paquet déposé par un tiers disposant d'une session | Chaque enregistrement reçu est déchiffré puis validé par les schémas Zod ; sinon il est **ignoré et compté**, jamais appliqué ; une modification locale ne remplace **jamais** une version distante illisible (`donnee_distante_invalide`, « mettez à jour l'application ») | — |
| Perte de données lors d'un conflit | Deux appareils modifient le même enregistrement hors ligne | La plus récente l'emporte, mais **chaque version écartée est conservée** dans une entrée d'audit `conflit_synchro` ; les journées sont fusionnées sans perdre d'événement | « La plus récente » dépend de l'**horloge des appareils** : une horloge fausse peut faire gagner la mauvaise version (elle reste dans l'audit) |
| Version obsolète servie par le cache | Bug corrigé mais ancienne version en cache | Invite « Nouvelle version disponible », `no-cache` sur `index.html` et `sw.js` | L'utilisateur choisit le moment de la mise à jour |

## 3. Code PIN : ce qu'il protège et ce qu'il ne protège pas

**Il protège** l'accès à l'interface : au démarrage (si activé), après le délai d'inactivité choisi (1 à 60 minutes), au retour sur l'onglet après ce délai, et sur demande (« Verrouiller maintenant », qui verrouille aussi les **autres onglets** ouverts de l'application, par `BroadcastChannel`). Tant que l'écran est verrouillé, l'application est masquée et inerte (aucun clic ni focus possible) ; une saisie en cours n'est pas perdue. Le verrouillage par inactivité reste propre à chaque onglet, et un déverrouillage ne déverrouille que l'onglet concerné.

**Il ne protège pas** les données enregistrées : ce n'est **pas** un chiffrement. Une personne disposant de l'appareil déverrouillé et des outils de développement du navigateur peut lire la base IndexedDB. Le PIN est une protection d'usage, comme le verrou d'un tiroir-caisse.

Détails techniques (`src/securite/pin.ts`, `src/securite/verrouillage.ts`) :

- 4 à 8 chiffres ; jamais stocké en clair — ni en base, ni dans `localStorage`, ni dans le journal d'audit (le hachage lui-même est masqué dans l'audit).
- Hachage **PBKDF2-HMAC-SHA-256**, **310 000 itérations** (recommandation OWASP), sel aléatoire de 16 octets, résultat de 256 bits ; le nombre d'itérations est enregistré avec le hachage pour pouvoir l'augmenter plus tard.
- Comparaison en **temps constant**.
- Compteur d'échecs et date de fin de temporisation dans `Parametres.verrouillage` (persistés). Avant la vérification (PBKDF2, hors transaction), l'essai est **réservé** dans une transaction qui vérifie la temporisation et incrémente le compteur (temporisation posée dès le seuil) : plusieurs onglets ne peuvent pas faire vérifier plus d'essais que le seuil n'en permet (revue K). Un succès remet le compteur à zéro en **relisant** l'état actuel dans la transaction d'écriture : jamais de réécriture du hachage du PIN (un code changé entre-temps dans un autre onglet n'est pas remplacé par l'ancien, et l'ancien code ne déverrouille plus).
- Audit (`action = verrouillage`) : définition, changement, désactivation du PIN, chaque déverrouillage réussi et chaque échec.
- Un PIN de 4 chiffres n'offre que 10 000 combinaisons : il résiste aux essais à l'écran (temporisation), pas à une attaque hors ligne sur le hachage extrait de l'appareil. Préférez 6 chiffres ou plus.
- **Le PIN est propre à l'appareil** : il n'est jamais exporté dans une sauvegarde et une restauration ne le modifie pas.
- PIN oublié : il ne peut pas être récupéré. Effacer les données du site dans le navigateur, puis restaurer la dernière sauvegarde.

## 4. Sauvegardes

| Type | Contenu | Où | Chiffrement |
|---|---|---|---|
| Export JSON | Toutes les tables + pièces jointes en base64 | Fichier téléchargé | Optionnel |
| Export ZIP (recommandé) | `donnees.json` + `pieces-jointes/<id>-<nom>` | Fichier téléchargé | Optionnel |
| Instantané local | Toutes les tables **sans** les pièces jointes | IndexedDB du même navigateur (7 quotidiens + 3 « avant restauration ») | Non |

- Chiffrement (`src/securite/chiffrement.ts`) : **AES-GCM 256 bits**, clé dérivée du mot de passe par **PBKDF2-SHA-256, 310 000 itérations**, sel de 16 octets et IV de 12 octets aléatoires à chaque export. Enveloppe JSON versionnée : `{ format, version, kdf, iterations, algorithme, contenu, sel, iv, donnees }` (base64). L'en-tête est authentifié (données additionnelles AES-GCM) : toute modification de l'en-tête ou des données fait échouer le déchiffrement avec le message « Mot de passe incorrect, ou fichier de sauvegarde altéré ».
- Mot de passe : saisi deux fois, au moins 10 caractères, indicateur de robustesse ; **sans lui, la sauvegarde est irrécupérable**.
- Les sauvegardes n'incluent ni le hachage du PIN ni les instantanés locaux.
- Restauration : lecture (empreinte SHA-256 du fichier) → mot de passe si chiffré → validation complète → aperçu (date, poste, compteurs comparés aux données actuelles) → confirmation explicite → instantané « avant restauration » des données actuelles → remplacement des données métier en **une seule transaction** (tout ou rien) → **fusion** du journal d'audit de la sauvegarde dans le journal local (jamais vidé) → entrée d'audit `restauration_sauvegarde` (empreinte SHA-256, date annoncée, compteurs avant/après par table, entrées d'audit ajoutées ou divergentes).
- **Limite : pas de signature des sauvegardes.** L'empreinte SHA-256 tracée identifie le fichier restauré (on peut la comparer à celle du fichier d'origine), mais rien n'empêche quelqu'un qui dispose d'une sauvegarde **non chiffrée** de la modifier (montants, journal d'audit de la sauvegarde) puis de la restaurer : les contrôles de cohérence refusent les incohérences grossières, pas une falsification soignée. Une signature HMAC demanderait une clé secrète propre à l'établissement, à conserver hors de l'appareil : hors périmètre. Parades : chiffrer les sauvegardes (AES-GCM authentifie le contenu : toute modification fait échouer le déchiffrement), les conserver hors de portée, et contrôler le journal d'audit local, qui garde la trace de chaque restauration et n'est jamais effacé par elle.
- Instantanés locaux : 7 quotidiens ou manuels, plus les 3 derniers « avant restauration » conservés à part (la rotation quotidienne ne les emporte pas).
- Les instantanés locaux protègent d'une fausse manipulation, **pas** de la perte de l'appareil ni de l'effacement des données du navigateur : seul un export copié ailleurs le fait. L'alerte « sauvegarde ancienne » rappelle d'exporter (`rappelSauvegardeJours`) ; la date de dernière sauvegarde n'est mise à jour qu'après l'écriture réussie du fichier (sélecteur d'enregistrement du navigateur) ou la confirmation de l'utilisateur (téléchargement).

## 5. Données stockées

| Emplacement | Contenu |
|---|---|
| IndexedDB `compta-transfert` | Opérations, dépôts, pièces jointes (Blob), journées, lots et profils d'import, journal d'audit (append-only), file de synchronisation (outbox, consommée par le moteur si la synchro est activée), paramètres (dont le hachage du PIN), instantanés ; si la synchro est activée : état de synchronisation (curseur, génération, appareil), révisions connues et **clé de données brute** (non chiffrée au repos, comme le reste de la base) |
| Serveur (Neon) | Uniquement si la synchro est activée : compte unique (sel, hachages, clé de données emballée), sessions (jeton haché), paquets chiffrés, morceaux de justificatifs chiffrés, compteurs d'essais. Jamais de donnée en clair |
| `localStorage` | Brouillons de formulaires (`compta-transfert:brouillon:*`), date de la demande de stockage persistant. Jamais de secret. |
| Cache du service worker | Fichiers de l'application (aucune donnée métier) |

Le stockage persistant (`navigator.storage.persist()`) est demandé au premier lancement : il empêche le navigateur d'effacer les données quand l'appareil manque de place. Son état est visible dans Paramètres › Stockage.

## 6. En-têtes HTTP et CSP

- CSP en balise `<meta>` dans `index.html` **et** en en-tête HTTP (`public/_headers`), identiques, plus `frame-ancestors 'none'` (sans effet en `<meta>`) :
  `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`.
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, `Strict-Transport-Security`.
- `Permissions-Policy` minimale : caméra autorisée pour l'application elle-même (photo d'un bordereau de dépôt), micro, géolocalisation, paiement, USB, etc. refusés.
- `offline.html` n'exécute aucun script et n'utilise aucun style en ligne (feuille `offline.css`).

## 7. Synchronisation multi-appareils chiffrée (Netlify + Neon)

Fonction **facultative** : sans compte, rien de ce qui suit ne s'exécute. Décision D‑20 de [`DECISIONS.md`](../DECISIONS.md), conception : `docs/superpowers/specs/2026-12-02-synchro-neon-design.md`. Code : `src/securite/clesSynchro.ts`, `src/securite/paquetSynchro.ts`, `src/donnees/synchro/`, `src/domaine/synchro.ts`, `serveur/`. Mise en ligne : [`DEPLOIEMENT.md`](DEPLOIEMENT.md) §8.

### 7.1 Clés et compte

- **Un seul compte**, un seul mot de passe, utilisé sur plusieurs appareils par la même personne. Le mot de passe est normalisé en **NFC** (même saisie sur tous les claviers), d'**au moins 12 caractères**, saisi deux fois, avec avertissement « sans ce mot de passe ni le code de secours, la copie en ligne est irrécupérable ».
- Sur l'appareil : **PBKDF2-SHA-256, 600 000 itérations**, sel aléatoire de 16 octets propre au compte → secret de 256 bits → **HKDF-SHA-256** en deux clés indépendantes :
  - la **clé de connexion**, envoyée au serveur à la place du mot de passe (le mot de passe ne quitte jamais l'appareil) ;
  - la **clé d'emballage** (AES-GCM 256, non extractible), qui **ne quitte jamais l'appareil**.
- La **clé de données** (AES-GCM 256, 32 octets aléatoires, générée à la création du compte) chiffre tous les enregistrements. Le serveur ne la reçoit qu'**emballée** par la clé d'emballage (AES-GCM, données additionnelles fixes). Changer de mot de passe ne fait que la ré-emballer : aucun enregistrement n'est rechiffré.
- Sur un appareil connecté, la clé de données est conservée **brute** dans IndexedDB (table locale `synchro`), pour synchroniser sans ressaisir le mot de passe. Ces octets bruts sont nécessaires pour la ré-emballer (changement de mot de passe, réinitialisation) ; la `CryptoKey` utilisée pour chiffrer et déchiffrer est, elle, non extractible. Cela n'ajoute pas de risque réaliste : un script capable de lire cette clé lirait de toute façon les données en clair de la même base. « Déconnecter cet appareil » l'efface.
- Un appareil **refuse** tout nombre d'itérations renvoyé par le serveur **inférieur à 310 000** (recommandation OWASP, comme le PIN et les sauvegardes), avant toute dérivation.
- **Côté serveur**, les secrets reçus (clé de connexion, code de secours) sont hachés par **PBKDF2-SHA-256 via WebCrypto, 100 000 itérations, sel de 16 octets** (et non scrypt : ces entrées sont déjà à forte entropie — clé dérivée de 256 bits, code de secours de 125 bits — donc le coût d'un hachage lent côté serveur n'est pas ce qui les protège ; WebCrypto évite en outre toute dépendance à `node:` et se teste dans le même environnement). Comparaison en temps constant ; une connexion sans compte coûte le même temps qu'une connexion avec compte (hachage factice).
- **Création du compte** protégée par le **code d'inscription** (`SYNCHRO_CODE_INSCRIPTION`) : variable d'environnement Netlify, jamais dans le dépôt, comparée en temps constant. Un seul compte peut exister ; une fois créé, toute nouvelle création est refusée.
- **Code de secours** : généré sur l'appareil à la création (25 caractères Crockford, 125 bits, en 5 groupes), **affiché une seule fois** (la fenêtre ne se ferme qu'après la case « J'ai noté mon code de secours »), jamais envoyé par chat ni stocké en clair ; le serveur n'en garde qu'un hachage. Il s'affiche **dès que le compte existe côté serveur** et que l'état local est enregistré : le premier envoi complet suit en arrière-plan, et aucune erreur ne peut plus empêcher l'affichage du code (elle est notée dans l'état de synchronisation).
- **Plusieurs onglets** : un cycle de synchronisation et toute réécriture en masse des données locales (raccordement, restauration, activation, déconnexion) s'excluent par un verrou Web Locks attendu (repli : file de l'onglet) : un cycle ne lit jamais des tables à moitié vidées, il ne peut donc pas envoyer de pierres tombales à la place des données restaurées.
- Le **PIN reste local** à chaque appareil et n'est jamais synchronisé.

### 7.2 Sessions, CSRF, temporisation

- **Session** : jeton aléatoire de 256 bits dans le cookie `ct_session`, `Path=/api; HttpOnly; Secure; SameSite=Strict`, durée de **90 jours glissants** : le cookie est ré-émis quand la session a été prolongée (au plus une fois par jour). Seul le **SHA-256 du jeton** est stocké. Paramètres › Synchronisation liste les appareils connectés et permet de **révoquer** une session.
- **Anti-CSRF** : toute méthode autre que GET/HEAD doit porter `X-Compta-Transfert: 1` (toujours exigé) **et** soit une `Origin` identique à celle de la requête, soit — repli pour les navigateurs qui envoient une `Origin` absente ou « null » (WebKit sous `Referrer-Policy: no-referrer`) — `Sec-Fetch-Site: same-origin`, en-tête posé par le navigateur qu'une page ne peut pas forger. Une `Origin` présente et différente, une `Origin` « null » sans `Sec-Fetch-Site`, ou `Sec-Fetch-Site: cross-site` / `same-site` : `403 csrf`. Pas de CORS : l'API n'est destinée qu'à l'application, de même origine.
- **Journaux du serveur** : une erreur inattendue (`500`) est journalisée avec son nom, son code (SQLSTATE de Postgres) et un message d'au plus 200 caractères, sur une ligne, dont toute chaîne de connexion `postgres://` / `postgresql://` est masquée. Jamais de corps de requête, de cookie ni de `DATABASE_URL` ; la réponse au client reste `{"code":"interne"}` sans détail.
- **Temporisation** : mêmes paliers que le PIN (`ESSAIS_AVANT_TEMPORISATION`, `dureeTemporisationMs` : 5 essais, puis 30 s doublées jusqu'à 15 min), comptés **côté serveur** et persistés. Deux clés **globales** (le compte est unique) : `connexion` (connexion, changement de mot de passe) et `secours` (réinitialisation et remise à zéro). Chaque essai est **sérialisé par un verrou consultatif** Postgres : des requêtes parallèles ne peuvent pas toutes passer avant l'écriture du blocage.
- **Risque accepté** : comme les clés sont globales, un tiers qui connaît l'adresse du site peut **garder la connexion et le code de secours bloqués** (au plus 15 minutes par fenêtre) en multipliant les essais. Les appareils **déjà connectés** continuent de synchroniser. Le compte étant unique et le propriétaire seul concerné, ce déni de service ciblé est préféré à une complexité supplémentaire.

### 7.3 Mot de passe oublié, code de secours

- **Un appareil est encore connecté** : « Mot de passe oublié » → code de secours + nouveau mot de passe. L'appareil ré-emballe sa clé de données sous le nouveau mot de passe ; rien n'est rechiffré ni perdu. Le serveur **révoque toutes les sessions** puis ouvre celle de l'appareil : les autres appareils se reconnectent avec le nouveau mot de passe. Refusé si le compte en ligne a été **recréé** depuis la dernière connexion de l'appareil (identité du compte = date de création `creeLe` mémorisée localement) : sa clé de données ne correspondrait plus.
- **Plus aucun appareil connecté** : le code de secours autorise une **remise à zéro** du compte en ligne (effacement de tout côté serveur : compte, sessions, paquets, morceaux, compteurs). On crée ensuite un nouveau compte ; un appareil qui a encore ses données les renvoie (« Fusionner »).
- Un cookie de session volé ne suffit pas : changement de mot de passe, réinitialisation et remise à zéro exigent le mot de passe actuel ou le code de secours, et sont soumis à la temporisation.
- **Sans mot de passe ni code de secours** : la copie en ligne est inutilisable ; les appareils gardent leurs données locales intactes.

### 7.4 Paquets et protocole (ce que voit le serveur)

- Un enregistrement est chiffré ainsi : JSON → **gzip** → **AES-GCM** avec la clé de données, IV aléatoire de 12 octets, **données additionnelles `table/id`**, préfixe de version, base64. Les morceaux de justificatifs (≤ 1 Mo) sont chiffrés de même, avec une adresse propre au justificatif.
- Le serveur stocke : `(table, id)`, une **révision globale** croissante, un indicateur de suppression (pierre tombale), le contenu chiffré, la date serveur et la session émettrice. Il **n'interprète jamais** le contenu. Les noms de table sont validés contre une liste blanche, les tailles bornées (4 Mo par requête, 500 enregistrements par envoi et par page de réception, et 4 Mo de contenu par page de réception, toujours au moins un enregistrement).
- **Journal d'audit** : synchronisé en **ajout seul**. Le serveur n'écrase jamais une entrée existante et ne les supprime **jamais**, pas même lors d'une restauration.
- **Conflits** : la modification la plus récente l'emporte ; les journées sont fusionnées sans perdre d'événement de clôture ou de réouverture ; seuls les réglages de calcul (devise, règles de balance, seuils, tolérance, fenêtre de doublon, rappel de sauvegarde) circulent, jamais `nomPoste`, le PIN ni la date de dernière sauvegarde. **Toute version écartée est conservée** dans une entrée d'audit `conflit_synchro` (avant/après).
- **Restauration d'une sauvegarde** sur un appareil synchronisé : tout le compte revient à cet état. Préalable : un cycle de synchronisation complet doit réussir (en ligne, session valide). Le serveur incrémente une **génération** et supprime tout sauf l'audit ; les appareils restés sur l'ancienne génération sont refusés (`generation_perimee`) et doivent choisir « Fusionner » ou « Remplacer » (instantané d'abord) : une modification hors ligne ne peut pas écraser silencieusement les données restaurées. La transmission est rejouable (`restaurationId`).

### 7.5 Limites connues

- **Métadonnées visibles** du serveur (voir §2) ; **le serveur peut supprimer ou rejouer une ancienne version**.
- **Horloges** : « la plus récente gagne » se fonde sur `modifieLe`, donc sur l'horloge de chaque appareil. Une horloge très en avance ou en retard fausse l'arbitrage (la version écartée reste dans l'audit).
- **Pas de synchronisation en arrière-plan** : rien ne part ni ne se met à jour tant que l'application est fermée.
- Mot de passe oublié et plus aucun appareil connecté : seule une **remise à zéro** est possible (voir §7.3).
- **Routage** : la règle `/* /index.html 200` de `_redirects` ne doit pas masquer `/api/*` ; vérifié en production le 2026-12-04, à revérifier après tout changement de `_redirects` ou de la configuration de la fonction (`DEPLOIEMENT.md` §8.5).
- La clé de données est stockée brute dans IndexedDB : elle n'est protégée que par l'appareil lui-même, comme le reste des données (voir §3 et §5).

## 8. Signaler un problème

Ne joignez jamais de sauvegarde non chiffrée ni de capture contenant des noms de clients à un signalement.
