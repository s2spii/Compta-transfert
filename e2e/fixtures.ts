/**
 * `test` des E2E : chaque test démarre avec une horloge fixée (début de l'écoulement du temps),
 * pour que « aujourd'hui », les données de démonstration (générées relativement à maintenant)
 * et les journées soient identiques quelle que soit l'heure d'exécution (un lancement à 7 h
 * donnerait sinon une journée du jour presque vide, un lancement à minuit changerait de jour
 * en plein test). Le temps s'écoule ensuite normalement (`clock.install`).
 */
import { test as base } from '@playwright/test';

/** Mardi 1er décembre 2026, 16 h 30 à Paris. */
export const MAINTENANT_PAR_DEFAUT = '2026-12-01T16:30:00+01:00';

export const test = base.extend<{ maintenant: string; horloge: void }>({
  maintenant: [MAINTENANT_PAR_DEFAUT, { option: true }],
  horloge: [
    async ({ page, maintenant }, utiliser) => {
      await page.clock.install({ time: new Date(maintenant) });
      await utiliser();
    },
    { auto: true },
  ],
});

export { expect } from '@playwright/test';
