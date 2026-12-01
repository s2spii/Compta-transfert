import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

/**
 * Mesures de performance (50 000 opérations, `npm run perf`) : séparées de `npm run e2e` car
 * longues (injection des données) et dépendantes de la machine. Build de production servi
 * par `vite preview`, comme les E2E. Un seul navigateur à la fois (mesures non perturbées).
 */
export default defineConfig({
  ...base,
  testDir: './e2e/perf',
  testMatch: '**/*.perf.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 10 * 60_000,
  projects: [
    { name: 'pc', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    {
      name: 'mobile',
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
    },
  ],
});
