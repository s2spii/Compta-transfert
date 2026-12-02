import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { configurationPwa } from './pwa.config.ts';

/**
 * Chemin de base de l'application (D-20). « / » par défaut (développement, tests, hébergement à la
 * racine d'un domaine) ; la publication GitHub Pages le fixe à « /<nom-du-dépôt>/ » via la
 * variable d'environnement BASE_PATH.
 */
function cheminDeBase(valeur: string | undefined): string {
  const brut = (valeur ?? '').trim();
  if (brut === '' || brut === '/') return '/';
  return `/${brut.replace(/^\/+|\/+$/g, '')}/`;
}

const base = cheminDeBase(process.env.BASE_PATH);

/**
 * En développement, Vite injecte des scripts et styles en ligne (préambule React Refresh, HMR)
 * que la CSP stricte de `index.html` bloquerait. La balise CSP est donc retirée uniquement
 * pour le serveur de dev ; elle reste active dans le build et `vite preview`.
 */
function retirerCspEnDeveloppement(): Plugin {
  return {
    name: 'compta-transfert:retirer-csp-dev',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(/<meta\s+http-equiv="Content-Security-Policy"[^>]*>\s*/i, '');
    },
  };
}

export default defineConfig({
  base,
  plugins: [react(), tailwindcss(), retirerCspEnDeveloppement(), VitePWA(configurationPwa(base))],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
  },
  preview: {
    port: 4173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      // offline.html est une page HTML à part entière (repli hors ligne du service worker) :
      // traitée par Vite pour que ses liens suivent le chemin de base.
      input: {
        application: fileURLToPath(new URL('./index.html', import.meta.url)),
        horsLigne: fileURLToPath(new URL('./offline.html', import.meta.url)),
      },
    },
  },
});
