/**
 * Parcours 11 : rendu mobile (390 px) — aucune page principale ne déborde horizontalement,
 * avec les données de démonstration (longues listes, montants, graphiques, tableaux).
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { attendrePageChargee, chargerDemo, PAGES_PRINCIPALES } from './outils';

/** Largeur du document comparée à celle de la fenêtre, et éléments qui dépassent (diagnostic). */
function mesurerDebordement(page: Page) {
  return page.evaluate(() => {
    const largeur = document.documentElement.clientWidth;
    const fautifs = [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.right > largeur + 1 && getComputedStyle(e).position !== 'fixed';
      })
      .slice(0, 5)
      .map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 60)} (droite ${Math.round(e.getBoundingClientRect().right)} px)`);
    return { scrollWidth: document.documentElement.scrollWidth, clientWidth: largeur, fautifs };
  });
}

test.describe('390 px', () => {
  test.skip(({ isMobile }) => !isMobile, 'Vérification propre au projet mobile (390 px)');

  for (const chemin of [...PAGES_PRINCIPALES, '/journee/2026-11-25', '/depots?onglet=comparaison']) {
    test(`pas de débordement horizontal : ${chemin}`, async ({ page }) => {
      await chargerDemo(page);
      await page.goto(chemin);
      await attendrePageChargee(page);
      const mesure = await mesurerDebordement(page);
      expect(mesure.clientWidth).toBe(390);
      expect(mesure.scrollWidth, `éléments qui dépassent : ${mesure.fautifs.join(' ; ')}`).toBeLessThanOrEqual(mesure.clientWidth);
    });
  }

  test('la liste des opérations tient sur des lignes denses (actions repliées)', async ({ page }) => {
    await chargerDemo(page);
    await page.goto('/operations');
    await attendrePageChargee(page);
    const lignes = page.getByRole('list', { name: 'Liste des opérations' }).locator(':scope > li');
    await expect(lignes.first()).toBeVisible();
    const nombre = await lignes.count();
    expect(nombre).toBeGreaterThanOrEqual(20);
    for (let i = 0; i < nombre; i++) {
      const boite = await lignes.nth(i).boundingBox();
      expect(boite?.height, `hauteur de la ligne ${i + 1}`).toBeLessThanOrEqual(80);
    }
    const premiere = lignes.first();
    await expect(premiere.getByRole('button', { name: /^Annuler l’opération/ })).toBeHidden();
    await premiere.getByRole('button', { name: /^Actions : opération du / }).click();
    await expect(premiere.getByRole('button', { name: /^Annuler l’opération/ })).toBeVisible();
  });

  test('pas de débordement horizontal : détail d’une opération et d’un dépôt', async ({ page }) => {
    await chargerDemo(page);
    for (const [liste, motif] of [
      ['/operations', / du \d\d\/\d\d\/\d{4}/],
      ['/depots', /^Dépôt de /],
    ] as const) {
      await page.goto(liste);
      await page.getByRole('link', { name: /^\d\d\/\d\d\/\d{4}/ }).filter({ visible: true }).first().click();
      await expect(page.getByRole('heading', { level: 1, name: motif })).toBeVisible();
      await attendrePageChargee(page);
      const mesure = await mesurerDebordement(page);
      expect(mesure.scrollWidth, `${liste} : ${mesure.fautifs.join(' ; ')}`).toBeLessThanOrEqual(mesure.clientWidth);
    }
  });
});
