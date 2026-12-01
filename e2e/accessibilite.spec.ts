/**
 * Parcours 10 : accessibilité (D-13) — axe-core (WCAG 2.0 A/AA, 2.1 AA) sur les pages
 * principales, avec les données de démonstration, en thème clair et sombre : aucune violation
 * « serious » ni « critical ».
 */
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { attendrePageChargee, chargerDemo, PAGES_PRINCIPALES } from './outils';

const PAGES = [...PAGES_PRINCIPALES, 'détail d’une opération'] as const;

/**
 * `@axe-core/playwright` est typé avec la `Page` de `playwright-core` 1.65 (hissé dans
 * `node_modules`) alors que les tests utilisent `@playwright/test` 1.63.0 (navigateur
 * préinstallé) : seules des méthodes récentes inutilisées par axe diffèrent.
 */
type PageAxe = ConstructorParameters<typeof AxeBuilder>[0]['page'];

async function ouvrir(page: Page, chemin: (typeof PAGES)[number]): Promise<void> {
  if (chemin === 'détail d’une opération') {
    await page.goto('/operations');
    await page.getByRole('link', { name: /^\d\d\/\d\d\/\d{4} \d\d:\d\d/ }).filter({ visible: true }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: / du \d\d\/\d\d\/\d{4}/ })).toBeVisible();
  } else {
    await page.goto(chemin);
  }
  await attendrePageChargee(page);
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`thème ${theme === 'light' ? 'clair' : 'sombre'}`, () => {
    test.use({ colorScheme: theme });

    for (const chemin of PAGES) {
      test(`axe-core : ${chemin}`, async ({ page }) => {
        await chargerDemo(page);
        await ouvrir(page, chemin);
        const resultat = await new AxeBuilder({ page: page as unknown as PageAxe }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
        const graves = resultat.violations
          .filter((v) => v.impact === 'serious' || v.impact === 'critical')
          .map((v) => ({
            regle: v.id,
            impact: v.impact,
            aide: v.help,
            elements: v.nodes.slice(0, 5).map((n) => `${n.target.join(' ')} — ${n.failureSummary?.split('\n').slice(1).join(' ') ?? ''}`),
          }));
        expect(graves, JSON.stringify(graves, null, 2)).toEqual([]);
      });
    }
  });
}
