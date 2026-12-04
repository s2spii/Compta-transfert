import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;

/**
 * Tests de bout en bout (E2E) : chaque test démarre avec un contexte de navigateur neuf,
 * donc une base IndexedDB vierge.
 *
 * Le service worker est bloqué par défaut : il ajoute un toast « prête à fonctionner hors
 * ligne » et une mise en cache qui n'ont rien à voir avec la fonctionnalité testée. Les specs
 * qui le concernent (fumée, hors ligne) l'autorisent avec `test.use({ serviceWorkers: 'allow' })`.
 *
 * Les mesures de performance (50 000 opérations) ont leur propre configuration :
 * `npm run perf` (`playwright.perf.config.ts`).
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  testIgnore: '**/synchro.spec.ts', // propre à playwright.synchro.config.ts
  fullyParallel: true,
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
  projects: [
    {
      name: 'pc',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'mobile',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 3,
      },
    },
  ],
  webServer: {
    command: 'npm run build && npm run preview',
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
