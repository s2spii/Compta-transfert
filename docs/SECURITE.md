# Sécurité et confidentialité

Ce document décrit ce que Compta-Transfert protège, comment, et ses limites. Il complète la décision D-12 de [`DECISIONS.md`](../DECISIONS.md). Code concerné : `src/securite/`, `src/sauvegarde/`, `src/pwa/`, `public/_headers`.

## 1. Principe : tout reste sur l'appareil

- Les données (opérations, dépôts, journées, pièces jointes, journal d'audit, paramètres) sont enregistrées **uniquement** dans le navigateur de l'appareil (IndexedDB).
- Aucun compte, aucun serveur applicatif, aucune télémétrie, aucune police ni script tiers : la politique de sécurité du contenu (CSP) n'autorise que l'origine de l'application (`'self'`).
- Le seul échange réseau est le téléchargement de l'application elle-même (et de ses mises à jour) depuis l'hébergement statique.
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
| IndexedDB `compta-transfert` | Opérations, dépôts, pièces jointes (Blob), journées, lots et profils d'import, journal d'audit (append-only), file de synchronisation (outbox, sans consommateur), paramètres (dont le hachage du PIN), instantanés |
| `localStorage` | Brouillons de formulaires (`compta-transfert:brouillon:*`), date de la demande de stockage persistant. Jamais de secret. |
| Cache du service worker | Fichiers de l'application (aucune donnée métier) |

Le stockage persistant (`navigator.storage.persist()`) est demandé au premier lancement : il empêche le navigateur d'effacer les données quand l'appareil manque de place. Son état est visible dans Paramètres › Stockage.

## 6. En-têtes HTTP et CSP

- CSP en balise `<meta>` dans `index.html` **et** en en-tête HTTP (`public/_headers`), identiques, plus `frame-ancestors 'none'` (sans effet en `<meta>`) :
  `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`.
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, `Strict-Transport-Security`.
- `Permissions-Policy` minimale : caméra autorisée pour l'application elle-même (photo d'un bordereau de dépôt), micro, géolocalisation, paiement, USB, etc. refusés.
- `offline.html` n'exécute aucun script et n'utilise aucun style en ligne (feuille `offline.css`).

## 7. Préparation d'un futur backend (synchronisation, comptes)

Rien de ceci n'est implémenté ; points à traiter lors de l'ajout d'une API :

- **Authentification** : comptes par poste ou par utilisateur (OIDC ou mots de passe hachés côté serveur avec Argon2id), sessions courtes ; le PIN local reste un verrou d'usage, distinct de l'authentification.
- **CSRF** : cookies de session `HttpOnly; Secure; SameSite=Strict` + jeton anti-CSRF (en-tête personnalisé) sur toute requête qui modifie des données ; vérifier `Origin`.
- **CSP** : ajouter l'origine de l'API à `connect-src` (et seulement elle) dans `index.html` et `_headers`.
- **CORS** : liste blanche stricte de l'origine de l'application.
- **Synchronisation** : la file `outbox` (entité, identifiant, action, version) et le champ `version` de chaque enregistrement sont prévus pour détecter les conflits ; valider côté serveur avec les mêmes schémas Zod (`src/domaine/schemas.ts`).
- **Chiffrement au repos** côté serveur et sauvegardes cloud chiffrées de bout en bout (réutiliser l'enveloppe `chiffrement.ts`).
- **Journal d'audit** : conserver son caractère append-only côté serveur (horodatage serveur, signature ou chaînage des entrées).

## 8. Signaler un problème

Ne joignez jamais de sauvegarde non chiffrée ni de capture contenant des noms de clients à un signalement.
