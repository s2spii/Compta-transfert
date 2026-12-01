import { expect, test } from './fixtures';

// Conditions réelles : service worker actif (la CSP doit aussi le laisser s'enregistrer).
test.use({ serviceWorkers: 'allow' });

test.describe('fumée', () => {
  test('la page d’accueil s’affiche sans erreur (CSP comprise)', async ({ page, isMobile }) => {
    const erreurs: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') erreurs.push(message.text());
    });
    page.on('pageerror', (erreur) => erreurs.push(erreur.message));

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Tableau de bord' })).toBeVisible();
    await expect(page).toHaveTitle(/Compta-Transfert/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await expect(page.getByRole('status').filter({ hasText: /En ligne|Hors ligne/ })).toBeVisible();

    const navigation = page.getByRole('navigation', { name: 'Navigation principale' });
    if (isMobile) {
      await expect(navigation.getByRole('link', { name: 'Saisie' })).toBeVisible();
      await expect(navigation.getByRole('button', { name: 'Plus' })).toBeVisible();
    } else {
      await expect(page.getByRole('complementary').getByRole('link', { name: /Nouvelle opération/ })).toBeVisible();
      await expect(navigation.getByRole('link', { name: 'Balances' })).toBeVisible();
    }
    expect(erreurs).toEqual([]);
  });

  test('navigation vers une page et page 404', async ({ page, isMobile }) => {
    await page.goto('/');
    if (isMobile) {
      await page.getByRole('button', { name: 'Plus' }).click();
      await page.getByRole('dialog', { name: 'Toutes les pages' }).getByRole('link', { name: 'Dépôts' }).click();
    } else {
      await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: 'Dépôts' }).click();
    }
    await expect(page.getByRole('heading', { level: 1, name: 'Dépôts' })).toBeVisible();
    await expect(page).toHaveURL(/\/depots$/);

    await page.goto('/adresse-inexistante');
    await expect(page.getByRole('heading', { level: 1, name: 'Page introuvable' })).toBeVisible();
  });

  test('raccourci N : nouvelle opération (hors champ de saisie)', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Raccourci clavier destiné au PC');
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Tableau de bord' })).toBeVisible();
    await page.keyboard.press('n');
    await expect(page).toHaveURL(/\/operations\/nouvelle$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Nouvelle opération' })).toBeVisible();
  });
});
