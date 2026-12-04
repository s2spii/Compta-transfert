# Déploiement et installation

Compta-Transfert est une application **100 % statique** : un dossier `dist/` (HTML, JS, CSS, icônes, service worker) à déposer sur n'importe quel hébergement de fichiers. Sans synchronisation, il n'y a ni serveur applicatif ni base de données côté serveur : les données restent sur chaque appareil. La **synchronisation multi-appareils** (facultative) ajoute une fonction Netlify et une base Neon : voir §8 (elle n'est prévue que pour Netlify ; les autres hébergements du §3 et du §4 servent l'application seule).

## 1. Construire

```bash
npm ci
npm run verifier   # typecheck, lint, tests, build
# ou seulement : npm run build
npm run preview    # vérification locale sur http://localhost:4173
```

Le dossier `dist/` contient notamment :

| Fichier | Rôle | Cache recommandé |
|---|---|---|
| `index.html` | Coquille de l'application | `no-cache` (toujours revalider) |
| `assets/*` | JS, CSS, polices (noms à empreinte) | 1 an, `immutable` |
| `sw.js`, `workbox-*.js` | Service worker (hors ligne, mises à jour) | `no-cache` pour `sw.js` |
| `manifest.webmanifest` | Manifeste PWA (installation) | `no-cache`, type `application/manifest+json` |
| `offline.html`, `offline.css` | Page affichée hors ligne pour une adresse hors application | `no-cache` |
| `pwa-*.png`, `maskable-icon-512x512.png`, `apple-touch-icon-180x180.png`, `favicon.ico`, `*.svg` | Icônes | court ou moyen |
| `_headers`, `_redirects` | En-têtes et réécritures (Netlify / Cloudflare Pages) | — |

**HTTPS est obligatoire** : les navigateurs n'activent le service worker (fonctionnement hors ligne, installation) que sur `https://` (ou `http://localhost` pour les essais).

## 2. Netlify

1. Nouveau site depuis le dépôt : commande de build `npm run build`, dossier de publication `dist`, Node 22.
2. `public/_headers` et `public/_redirects` sont copiés dans `dist/` et appliqués automatiquement :
   - `_headers` : CSP, `nosniff`, `no-referrer`, `Permissions-Policy`, `X-Frame-Options`, HSTS, cache long pour `/assets/*`, `no-cache` pour `index.html`, `sw.js`, le manifeste et `offline.html` ;
   - `_redirects` : `/* /index.html 200`, pour qu'une adresse comme `/journee/2026-12-01` fonctionne dès la première visite (avant l'installation du service worker).
3. Activer HTTPS (certificat automatique) et « Force HTTPS ».

Glisser-déposer du dossier `dist/` dans l'interface Netlify : même résultat.

## 3. Cloudflare Pages

1. Projet Pages relié au dépôt : commande `npm run build`, dossier `dist`, variable `NODE_VERSION=22`.
2. `_headers` est pris en charge tel quel. Le routage des pages de l'application vers `index.html` est le comportement par défaut de Pages quand il n'y a pas de `404.html` : la règle de `_redirects` est alors inutile (Pages peut la signaler comme redondante ; sans conséquence).
3. HTTPS est automatique.

## 4. Serveur nginx (ou équivalent)

Attention : dans nginx, un bloc `location` qui contient un `add_header` n'hérite plus des `add_header` du niveau supérieur. Les en-têtes de sécurité sont donc placés dans un fichier inclus dans **chaque** bloc.

`/etc/nginx/snippets/compta-transfert-securite.conf` :

```nginx
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "no-referrer" always;
add_header Permissions-Policy "camera=(self), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), interest-cohort=()" always;
add_header X-Frame-Options "DENY" always;
add_header Cross-Origin-Opener-Policy "same-origin" always;
add_header Strict-Transport-Security "max-age=31536000" always;
```

Site :

```nginx
server {
  listen 443 ssl http2;
  server_name caisse.example.fr;
  root /var/www/compta-transfert/dist;

  # Assets à empreinte : cache d'un an
  location /assets/ {
    include snippets/compta-transfert-securite.conf;
    add_header Cache-Control "public, max-age=31536000, immutable";
    try_files $uri =404;
  }

  # Fichiers non hachés : toujours revalider
  location ~ ^/(sw\.js|manifest\.webmanifest|offline\.html)$ {
    include snippets/compta-transfert-securite.conf;
    add_header Cache-Control "no-cache";
    try_files $uri =404;
  }

  # Application monopage : toute adresse inconnue → index.html (revalidé à chaque fois)
  location / {
    include snippets/compta-transfert-securite.conf;
    add_header Cache-Control "no-cache";
    try_files $uri /index.html;
  }
}

server {
  listen 80;
  server_name caisse.example.fr;
  return 301 https://$host$request_uri;
}
```

Le fichier `mime.types` fourni avec nginx associe déjà `.webmanifest` à `application/manifest+json` (sinon, l'y ajouter : un bloc `types {}` dans `server` remplacerait toute la table).

Apache : mêmes en-têtes avec `Header always set …` et `FallbackResource /index.html`.

Vérification après déploiement :

```bash
curl -sI https://caisse.example.fr/ | grep -iE "content-security|x-frame|nosniff|referrer|permissions|cache-control"
curl -sI https://caisse.example.fr/sw.js | grep -i cache-control
```

Puis, dans Chrome : DevTools › Application › Manifest (aucune erreur, icônes affichées) et › Service workers (« activated and is running »).

## 5. Mises à jour

- Déployer simplement la nouvelle version. Au prochain lancement (ou dans l'heure si l'application reste ouverte), l'application affiche « Nouvelle version disponible » ; l'utilisateur choisit « Mettre à jour » au moment qui lui convient. Aucune recharge n'est imposée pendant une saisie ; les brouillons de formulaires sont de toute façon conservés.
- Les anciens caches sont supprimés automatiquement.
- Ne pas renommer l'origine (domaine) : les données IndexedDB sont liées à l'origine. Changer de domaine revient à repartir d'une base vide (exporter puis restaurer une sauvegarde pour migrer).

## 6. Installer l'application

Ouvrir l'adresse HTTPS une première fois **en ligne**. Le message « Application prête à fonctionner hors ligne » confirme que tout est en cache.

### PC (Windows, macOS, Linux)

- **Chrome / Edge** : icône « Installer » dans la barre d'adresse (ou menu ⋮ › « Installer Compta-Transfert »). L'application s'ouvre dans sa propre fenêtre, avec un raccourci sur le bureau ou dans le menu Démarrer. Clic droit sur l'icône : raccourcis « Nouvelle opération » et « Journée du jour ».
- **Firefox** : pas d'installation PWA ; utiliser l'application dans un onglet épinglé (elle fonctionne aussi hors ligne).
- **Safari (macOS 14+)** : menu Fichier › « Ajouter au Dock ».

### Android

- **Chrome** : bannière « Ajouter à l'écran d'accueil », ou menu ⋮ › « Installer l'application ». Un appui long sur l'icône affiche les raccourcis.
- Une fois installée, Chrome accorde généralement le stockage persistant (vérifier dans Paramètres › Stockage).

### iPhone / iPad (iOS, iPadOS)

- **Safari** obligatoirement : bouton Partager › « Sur l'écran d'accueil ».
- iOS peut effacer les données d'un site web non installé après plusieurs semaines sans utilisation : **installer l'application sur l'écran d'accueil** et exporter des sauvegardes régulièrement.
- Les raccourcis d'icône ne sont pas pris en charge par iOS.

## 7. Après l'installation

1. Paramètres › Général : donner un nom au poste (« Caisse comptoir »).
2. Paramètres › Sécurité : activer le code PIN si l'appareil est accessible à d'autres personnes.
3. Paramètres › Stockage : vérifier que le stockage persistant est accordé.
4. Paramètres › Sauvegarde : exporter une première sauvegarde (ZIP, chiffrée si elle quitte la boutique) et la copier sur un autre support. Le tableau de bord rappelle de recommencer selon le délai choisi (7 jours par défaut).
5. Changer d'appareil : exporter sur l'ancien, installer sur le nouveau, Paramètres › Sauvegarde › « Restaurer une sauvegarde ». Le code PIN n'est pas transféré : le redéfinir sur le nouvel appareil.

## 8. Synchronisation multi-appareils : Netlify + Neon

Cette section met en ligne l'API de synchronisation (une seule fonction Netlify, `/api/*`, sur la **même origine** que l'application : la CSP `connect-src 'self'` reste inchangée) et la base Neon qu'elle utilise. Principe, clés et limites : [`SECURITE.md`](SECURITE.md) §7 ; conception : [`superpowers/specs/2026-12-02-synchro-neon-design.md`](superpowers/specs/2026-12-02-synchro-neon-design.md). Le serveur ne reçoit que des paquets chiffrés : il ne peut lire aucune donnée.

### 8.1 Prérequis

- Un compte **Netlify** et un compte **Neon**, tous deux en offre gratuite suffisante pour un seul utilisateur.
- Node.js 22 et la CLI Netlify (`npm install -g netlify-cli`, ou `npx netlify`) pour un déploiement depuis un poste ; ou un site relié au dépôt Git.
- Un code d'inscription (`SYNCHRO_CODE_INSCRIPTION`) : une chaîne aléatoire d'au moins 20 caractères que vous générez vous-même, par exemple `openssl rand -base64 24`. Il ne sert qu'à créer le compte, une seule fois.

### 8.2 Base Neon

1. Créer un projet Neon, région **`aws-eu-central-1` (Francfort)** : la plus proche de l'Europe, et celle visée par la conception.
2. Copier la **chaîne de connexion** (« connection string », `postgresql://…`) du projet. Elle contient un mot de passe : elle ne se colle que dans les variables d'environnement Netlify (§8.3), **jamais** dans le dépôt, un fichier suivi par Git, un ticket ou une conversation.
3. Rien d'autre à faire : le schéma est **créé et migré automatiquement** par la fonction à son premier appel (migrations 1 et 2, versionnées, sous verrou consultatif ; table `schema_migrations`). Aucune étape manuelle de migration.

L'offre gratuite de Neon met la base en veille après quelques minutes d'inactivité : la première requête après une pause est un peu plus lente. C'est la raison pour laquelle l'application n'interroge jamais le serveur toutes les minutes (voir [`ARCHITECTURE.md`](ARCHITECTURE.md) §13).

### 8.3 Site Netlify et variables d'environnement

1. Créer le site (§2) ; `netlify.toml` à la racine du dépôt fournit déjà la configuration :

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

2. Ajouter **deux variables d'environnement** (Netlify › Site configuration › Environment variables, ou `netlify env:set`), marquées **secrètes** et disponibles pour les **fonctions** (« Functions » et « Runtime ») :

   | Variable | Contenu |
   |---|---|
   | `DATABASE_URL` | Chaîne de connexion Neon (§8.2) |
   | `SYNCHRO_CODE_INSCRIPTION` | Code d'inscription choisi (§8.1) |

   Sans `DATABASE_URL`, la fonction répond `503` (« Base de données non configurée ») ; sans `SYNCHRO_CODE_INSCRIPTION`, aucune création de compte n'est possible (toujours refusée), ce qui est volontairement le comportement sûr par défaut.

   Constaté sur l'offre gratuite (2026-12-04) : l'API Netlify refuse de choisir les portées (« Upgrade your Netlify account to set specific scopes ») et une valeur secrète ne peut pas s'appliquer à la portée `post_processing`. Saisies dans l'interface avec « Contains secret values », les deux variables sont acceptées en contexte **Production** avec les portées `builds`, `functions` et `runtime`, ce qui suffit à la fonction. **Toute modification d'une variable demande un redéploiement** pour que la fonction la voie.
3. La fonction `netlify/functions/api.mts` est servie sur `/api/*` (`export const config = { path: '/api/*' }`). Le service worker exclut déjà `/api/` du repli de navigation.
4. Région des fonctions : à régler dans Netlify (Site configuration › Functions › Region) sur une région d'Europe si l'offre le permet. Sinon la latence est un peu plus élevée, sans conséquence pour la confidentialité (données chiffrées).

### 8.4 Déployer

Avant de déployer : `npm run verifier` (il compile aussi la fonction avec `npm run verifier:serveur`, qui échoue si le bundle de la fonction ne se construit pas, par exemple après un import que le bundler Netlify ne sait pas résoudre, comme l'alias `@/` interdit dans `serveur/` par ESLint). Puis, depuis un poste connecté à Netlify :

```bash
npx netlify login        # une fois
npx netlify link         # une fois : relier le dossier au site
npx netlify deploy --build --prod
```

Ou relier le dépôt Git au site : chaque fusion sur la branche de production redéploie. L'adresse du site n'est pas à changer ensuite : la base IndexedDB de chaque appareil est liée à l'origine (voir §5).

Depuis un environnement dont le réseau passe par un proxy HTTPS (session cloud, réseau d'entreprise), deux réglages ont été nécessaires pour le premier déploiement :

```bash
# La CLI (Node) n'utilise le proxy HTTPS_PROXY qu'avec cette variable (Node ≥ 22.21)
export NODE_USE_ENV_PROXY=1
npx netlify link --id <identifiant du site>
# « Netlify Build » interroge un service d'extensions que le proxy peut bloquer :
# construire localement, puis déployer sans l'étape de build de Netlify
npm run build
npx netlify deploy --no-build --prod --dir dist --functions netlify/functions
```

### 8.5 Vérifications après déploiement

Remplacer `https://MON-SITE.netlify.app` par l'adresse réelle (aucun identifiant dans l'URL) :

```bash
# 1. La fonction répond (sans toucher la base) : {"ok":true}
curl -s https://MON-SITE.netlify.app/api/sante
# 2. La base est joignable et migrée : {"existe":false} avant la création du compte
curl -s https://MON-SITE.netlify.app/api/compte
# 3. Les en-têtes de l'application sont intacts
curl -sI https://MON-SITE.netlify.app/ | grep -iE "content-security|x-frame|nosniff|cache-control"
```

- **Routage `/api/*` et règle `_redirects`** : `public/_redirects` contient `/* /index.html 200`. **Vérifié en production le 2026-12-04** : la fonction configurée par `path` passe avant cette réécriture (`/api/sante` renvoie `{"ok":true}`, une adresse comme `/journee/2026-12-01` renvoie l'application). Si un jour `curl …/api/sante` renvoyait le HTML de l'application, la règle masquerait l'API : il faudrait alors exclure `/api/*` de la réécriture générale, puis redéployer.
- **Script ajouté par Netlify** : sur l'offre gratuite, Netlify insère dans `index.html` un commentaire et un script `/.netlify/scripts/hud`. La CSP bloque les scripts et styles en ligne que ce script tente d'ajouter : des erreurs « Content Security Policy » apparaissent dans la console du navigateur, sans effet sur l'application. Ne pas assouplir la CSP pour les faire disparaître.
- `/api/compte` renvoyant `503` : `DATABASE_URL` manquante ou mal copiée ; `500` : consulter les journaux de la fonction (Netlify › Logs › Functions) : une ligne `Erreur interne <nom> [<code SQLSTATE>] : <message>` (message tronqué à 200 caractères, chaîne de connexion masquée ; jamais de secret, de cookie ni de donnée).
- Dans le navigateur : créer le compte (Paramètres › Synchronisation) avec le code d'inscription, noter le code de secours, puis connecter un second navigateur ou appareil et vérifier qu'une opération saisie sur l'un apparaît sur l'autre.
- Une fois le compte créé, `/api/compte` répond `{"existe":true,…}` et toute nouvelle création est refusée : le code d'inscription ne sert plus (le retirer des variables est possible ; il faudra en définir un de nouveau pour recréer le compte après une remise à zéro).

### 8.6 Site en production

- Adresse : **https://compta-transfert-7214e8.netlify.app** (site Netlify `compta-transfert-7214e8`).
- Base : projet Neon `compta-transfert`, région `aws-eu-central-1` (Francfort), PostgreSQL 17.
- Mis en ligne le 2026-12-04. Vérifications passées :
  - en-têtes de sécurité, `sw.js` en `no-cache`, routage des pages ;
  - `/api/sante` → `{"ok":true}` et `/api/compte` → `{"existe":false}` (base joignable, migrations appliquées) ;
  - requêtes d'écriture sans en-tête anti-CSRF ou d'une autre origine → `403` ;
  - manifeste valide et service worker actif dans Chromium.
- Les variables `DATABASE_URL` et `SYNCHRO_CODE_INSCRIPTION` vivent uniquement dans Netlify (jamais dans le dépôt).

### 8.7 Exploitation

- **Sauvegardes** : la copie en ligne n'est pas une sauvegarde. Continuer d'exporter des sauvegardes chiffrées (README, §5 de l'utilisation).
- **Espace** : Paramètres › Synchronisation affiche l'espace utilisé sur 512 Mo, avec une alerte à 80 %. Les offres gratuites visent des scans d'environ 50 Ko (une vingtaine par mois).
- **Quotas gratuits** : les temps de calcul Neon et le nombre d'appels de fonctions de Netlify sont limités ; l'application évite l'interrogation permanente (5 minutes tant qu'elle est visible, rien quand elle est fermée).
- **Mise à jour de l'application** : si un appareil affiche « Mettez à jour l'application » (une donnée écrite par une version plus récente n'est pas lisible), recharger la page sur cet appareil et accepter « Nouvelle version disponible ».

### 8.8 Développement local

```bash
npm run dev:api       # API locale sur http://localhost:8788 (base PGlite en mémoire, perdue à l'arrêt)
npm run dev           # dans un autre terminal : Vite proxifie /api vers le port 8788
npm run serveur-local # dist/ + API sur un seul port (après npm run build), pour tester le site construit
npm run e2e:synchro   # E2E de synchronisation : deux contextes de navigateur, serveur local sur le port 4174
```

Le code d'inscription du serveur local est `SYNCHRO_CODE_INSCRIPTION` si la variable est définie dans l'environnement, sinon `code-local` ; `npm run e2e:synchro` utilise un code fixe de test. Aucune de ces commandes ne touche Netlify ni Neon, et aucun secret n'est nécessaire. Le serveur local appelle le **même routeur** (`serveur/routeur.ts`) que la fonction Netlify : seul le pilote de base diffère (PGlite au lieu de Neon).
