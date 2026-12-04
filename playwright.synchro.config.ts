import { defineConfig, devices } from '@playwright/test';

const PORT = 4174;

/**
 * E2E de synchronisation : deux contextes de navigateur (deux appareils, bases IndexedDB
 * séparées) face au serveur local `scripts/serveur-local.ts` (dist/ + /api/* sur PGlite en mémoire).
 * Lancement : `npm run e2e:synchro`. Séparé de `playwright.config.ts` pour ne pas alourdir `npm run e2e`.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/synchro.spec.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris',
    trace: 'retain-on-failure',
    serviceWorkers: 'block',
  },
  projects: [{ name: 'pc', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } }],
  webServer: {
    command: 'npm run build && SYNCHRO_CODE_INSCRIPTION=e2e-code npx tsx scripts/serveur-local.ts --port 4174',
    url: `http://localhost:${PORT}/api/sante`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
