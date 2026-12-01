/**
 * Configuration de la PWA (vite-plugin-pwa / Workbox).
 *
 * Fichier possédé par l'agent « pwa-securite-sauvegarde » à partir du lot 2.
 * Il est isolé de `vite.config.ts` pour éviter les conflits d'édition.
 */
import type { VitePWAOptions } from 'vite-plugin-pwa';

export const configurationPwa: Partial<VitePWAOptions> = {
  // Invite « Nouvelle version disponible » : jamais de rechargement forcé pendant une saisie (D-11).
  registerType: 'prompt',
  // L'enregistrement est fait par le code applicatif (src/pwa/), pas par un script injecté.
  injectRegister: false,
  includeAssets: ['favicon.svg', 'icone.svg'],
  manifest: {
    id: '/',
    name: 'Compta-Transfert',
    short_name: 'Compta-T',
    description:
      "Suivi quotidien des transferts d'argent Western Union, RIA et MoneyGram : balances, journée, dépôts, rapprochement.",
    lang: 'fr',
    dir: 'ltr',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    theme_color: '#1d3fae',
    background_color: '#f7f8fa',
    categories: ['finance', 'business', 'productivity'],
    icons: [
      { src: 'icone.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      { src: 'icone.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' },
    ],
  },
  workbox: {
    navigateFallback: 'index.html',
    navigateFallbackDenylist: [/^\/api\//],
    globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2,webmanifest}'],
    cleanupOutdatedCaches: true,
    // Le chunk PDF (jsPDF) dépasse la limite par défaut de 2 Mo.
    maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
  },
  devOptions: {
    enabled: false,
  },
};
