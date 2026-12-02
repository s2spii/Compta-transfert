import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Module virtuel fourni par vite-plugin-pwa au build : remplacé par un bouchon en test.
      'virtual:pwa-register/react': fileURLToPath(new URL('./src/test/bouchons/pwa-register-react.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'serveur/**/*.test.ts', 'scripts/**/*.test.ts'],
    restoreMocks: true,
    // Fuseau fixe : les tests de dates sont reproductibles quel que soit l'appareil.
    env: { TZ: 'Europe/Paris' },
    coverage: {
      provider: 'v8',
      include: ['src/domaine/**', 'src/donnees/**', 'src/export/**'],
      exclude: ['**/*.test.ts', '**/*.test.tsx'],
    },
  },
});
