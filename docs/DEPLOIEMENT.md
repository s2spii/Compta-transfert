# Déploiement et installation

Compta-Transfert est une application **100 % statique** : un dossier `dist/` (HTML, JS, CSS, icônes, service worker) à déposer sur n'importe quel hébergement de fichiers. Il n'y a ni serveur applicatif ni base de données côté serveur : les données restent sur chaque appareil.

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
| `offline.html`, `offline.css` | Page affichée hors ligne pour une adresse hors application (`offline.html` est une entrée Vite, à la racine du projet) | `no-cache` |
| `pwa-*.png`, `maskable-icon-512x512.png`, `apple-touch-icon-180x180.png`, `favicon.ico`, `*.svg` | Icônes | court ou moyen |
| `_headers`, `_redirects` | En-têtes et réécritures (Netlify / Cloudflare Pages) | — |

**HTTPS est obligatoire** : les navigateurs n'activent le service worker (fonctionnement hors ligne, installation) que sur `https://` (ou `http://localhost` pour les essais).

### Chemin de base

Par défaut l'application est servie à la racine du domaine (`/`). Pour la servir sous un sous-chemin (cas de GitHub Pages : `/<nom-du-dépôt>/`), fixer la variable `BASE_PATH` au moment du build :

```bash
BASE_PATH=/Compta-transfert/ npm run build
```

Le routeur, le manifeste (`start_url`, `scope`, raccourcis), le service worker et `offline.html` suivent ce chemin.

## 2. GitHub Pages (publication actuelle)

Adresse : **https://s2spii.github.io/Compta-transfert/**

- Le workflow `.github/workflows/publication-pages.yml` publie automatiquement à chaque push sur la branche par défaut : vérifications (types, lint, tests unitaires), build avec `BASE_PATH=/<nom-du-dépôt>/`, copie de `index.html` en `404.html`, déploiement. Si une vérification échoue, rien n'est publié et la version en ligne reste la précédente.
- **Prérequis, une seule fois** : dans le dépôt GitHub, *Settings › Pages › Build and deployment › Source* : **GitHub Actions**. Relancer ensuite le workflow (*Actions › Publication GitHub Pages › Run workflow*) ou pousser un commit.
- **Adresses profondes** : GitHub Pages ne réécrit pas les adresses. `404.html` (copie de `index.html`) sert donc l'application pour une adresse comme `/Compta-transfert/journee` ouverte avant l'installation du service worker ; ensuite, le service worker sert directement l'application, en ligne comme hors ligne.
- **Limites d'en-têtes** : GitHub Pages ne permet pas d'en-têtes HTTP personnalisés ; `_headers` et `_redirects` y sont ignorés. Restent actifs : HTTPS imposé par `github.io`, la CSP en `<meta>` de `index.html` et `offline.html`, `Referrer-Policy` en `<meta>`. Ne sont **pas** appliqués : `frame-ancestors` / `X-Frame-Options` (protection contre l'intégration de la page dans un cadre), `Permissions-Policy`, et les durées de cache recommandées ci-dessus. Pour ces protections supplémentaires, préférer Netlify ou Cloudflare Pages (sections suivantes), qui appliquent `_headers` tel quel.
- Chaque visiteur dispose de **ses propres données**, stockées dans son navigateur : publier l'adresse ne partage aucune donnée.

## 3. Netlify

1. Nouveau site depuis le dépôt : commande de build `npm run build`, dossier de publication `dist`, Node 22.
2. `public/_headers` et `public/_redirects` sont copiés dans `dist/` et appliqués automatiquement :
   - `_headers` : CSP, `nosniff`, `no-referrer`, `Permissions-Policy`, `X-Frame-Options`, HSTS, cache long pour `/assets/*`, `no-cache` pour `index.html`, `sw.js`, le manifeste et `offline.html` ;
   - `_redirects` : `/* /index.html 200`, pour qu'une adresse comme `/journee/2026-12-01` fonctionne dès la première visite (avant l'installation du service worker).
3. Activer HTTPS (certificat automatique) et « Force HTTPS ».

Glisser-déposer du dossier `dist/` dans l'interface Netlify : même résultat.

## 4. Cloudflare Pages

1. Projet Pages relié au dépôt : commande `npm run build`, dossier `dist`, variable `NODE_VERSION=22`.
2. `_headers` est pris en charge tel quel. Le routage des pages de l'application vers `index.html` est le comportement par défaut de Pages quand il n'y a pas de `404.html` : la règle de `_redirects` est alors inutile (Pages peut la signaler comme redondante ; sans conséquence).
3. HTTPS est automatique.

## 5. Serveur nginx (ou équivalent)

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

## 6. Mises à jour

- Déployer simplement la nouvelle version. Au prochain lancement (ou dans l'heure si l'application reste ouverte), l'application affiche « Nouvelle version disponible » ; l'utilisateur choisit « Mettre à jour » au moment qui lui convient. Aucune recharge n'est imposée pendant une saisie ; les brouillons de formulaires sont de toute façon conservés.
- Les anciens caches sont supprimés automatiquement.
- Ne pas renommer l'origine (domaine) : les données IndexedDB sont liées à l'origine. Changer de domaine revient à repartir d'une base vide (exporter puis restaurer une sauvegarde pour migrer).

## 7. Installer l'application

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

## 8. Après l'installation

1. Paramètres › Général : donner un nom au poste (« Caisse comptoir »).
2. Paramètres › Sécurité : activer le code PIN si l'appareil est accessible à d'autres personnes.
3. Paramètres › Stockage : vérifier que le stockage persistant est accordé.
4. Paramètres › Sauvegarde : exporter une première sauvegarde (ZIP, chiffrée si elle quitte la boutique) et la copier sur un autre support. Le tableau de bord rappelle de recommencer selon le délai choisi (7 jours par défaut).
5. Changer d'appareil : exporter sur l'ancien, installer sur le nouveau, Paramètres › Sauvegarde › « Restaurer une sauvegarde ». Le code PIN n'est pas transféré : le redéfinir sur le nouvel appareil.
