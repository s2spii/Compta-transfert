/**
 * Configuration de la PWA (vite-plugin-pwa / Workbox) — D-11.
 *
 * Fichier possédé par l'agent « pwa-securite-sauvegarde » ; isolé de `vite.config.ts`.
 *
 * - Manifeste français, couleurs alignées sur les jetons de `src/index.css` (« bic » #1d3fae,
 *   « papier » #f3f5f9), icônes PNG générées depuis `public/icone.svg` par
 *   `@vite-pwa/assets-generator` et versionnées dans `public/`.
 * - Workbox : précache de l'app shell et de tous les assets (pages chargées à la demande
 *   comprises), navigation SPA servie par `index.html`, page `offline.html` en repli pour toute
 *   navigation hors application indisponible, nettoyage des anciens caches.
 * - Mise à jour sur invitation (`registerType: 'prompt'`), jamais de rechargement forcé.
 */
import type { VitePWAOptions } from 'vite-plugin-pwa';

/** Jetons de design (src/index.css). */
const COULEUR_BIC = '#1d3fae';
const COULEUR_PAPIER = '#f3f5f9';

/**
 * @param base chemin de base de l'application (« / » ou « /<nom-du-dépôt>/ »), voir D-20.
 */
export function configurationPwa(base = '/'): Partial<VitePWAOptions> {
  return {
    registerType: 'prompt',
    // L'enregistrement est fait par le code applicatif (src/pwa/), pas par un script injecté.
    injectRegister: false,
    // Les icônes, offline.css (public/) et offline.html (entrée Vite) sont déjà couverts par
    // `workbox.globPatterns` : pas de liste en double dans le précache.
    includeAssets: [],
    includeManifestIcons: false,
    manifest: {
      id: base,
      name: 'Compta-Transfert',
      short_name: 'Compta-T',
      description:
        'Suivi quotidien des transferts d’argent Western Union, RIA et MoneyGram : balances, journée, dépôts et rapprochement. Fonctionne sans Internet ; les données restent sur l’appareil.',
      lang: 'fr',
      dir: 'ltr',
      start_url: base,
      scope: base,
      display: 'standalone',
      display_override: ['standalone', 'minimal-ui'],
      orientation: 'any',
      theme_color: COULEUR_BIC,
      background_color: COULEUR_PAPIER,
      categories: ['finance', 'business', 'productivity'],
      prefer_related_applications: false,
      icons: [
        { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
        { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
        { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        { src: 'icone.svg', sizes: 'any', type: 'image/svg+xml' },
      ],
      shortcuts: [
        {
          name: 'Nouvelle opération',
          short_name: 'Saisie',
          description: 'Saisir un envoi ou un retrait',
          url: `${base}operations/nouvelle`,
          icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
        },
        {
          name: 'Journée du jour',
          short_name: 'Journée',
          description: 'Récapitulatif et clôture de la journée',
          url: `${base}journee`,
          icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
        },
      ],
    },
    workbox: {
      // Navigation dans l'application (/, /journee, /operations/…) : servie par l'app shell précaché.
      navigateFallback: 'index.html',
      // Hors application : API future, fichiers (chemin avec extension) → réseau, sinon offline.html.
      navigateFallbackDenylist: [new RegExp(`^${base}api/`), /\/[^/?]+\.[a-z0-9]+$/i],
      // Le manifeste est ajouté au précache par le plugin lui-même.
      globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
      cleanupOutdatedCaches: true,
      // Le chunk PDF (jsPDF) dépasse la limite par défaut de 2 Mo.
      maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      runtimeCaching: [
        {
          // Toute navigation non servie par l'app shell : réseau, puis page hors ligne précachée.
          urlPattern: ({ request }) => request.mode === 'navigate',
          handler: 'NetworkOnly',
          options: {
            precacheFallback: { fallbackURL: 'offline.html' },
          },
        },
      ],
    },
    devOptions: {
      enabled: false,
    },
  };
}
