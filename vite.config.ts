import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { configurationPwa } from './pwa.config.ts';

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
  plugins: [react(), tailwindcss(), retirerCspEnDeveloppement(), VitePWA(configurationPwa)],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    // `npm run dev:api` : API locale sur une base en mémoire.
    proxy: { '/api': 'http://localhost:8788' },
  },
  preview: {
    port: 4173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 800,
  },
});
