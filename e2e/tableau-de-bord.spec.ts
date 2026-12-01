/**
 * Tableau de bord et notifications : date du jour réactive (passage de minuit sans
 * rechargement) et toasts visibles et annoncés au-dessus d'un dialogue modal.
 */
import { expect, test } from './fixtures';
import { saisirOperation } from './outils';

test.describe('passage de minuit', () => {
  // 23 h 58 à Paris : la minuterie du jour courant passe toutes les minutes.
  test.use({ maintenant: '2026-12-01T23:58:00+01:00' });

  test('la date et l’activité du jour passent au lendemain sans rechargement', async ({ page }) => {
    await saisirOperation(page, { operateur: 'WU', type: 'ENVOI', montant: '50' });
    await page.goto('/');
    const entete = page.getByRole('main').getByText('mardi 1 décembre 2026', { exact: true });
    await expect(entete).toBeVisible();
    const envois = page.getByRole('region', { name: 'Aujourd’hui' }).getByRole('listitem').filter({ hasText: 'Envois' });
    await expect(envois).toContainText('50,00 €');

    await page.clock.fastForward('03:00');
    await expect(page.getByRole('main').getByText('mercredi 2 décembre 2026', { exact: true })).toBeVisible();
    // L'activité « Aujourd’hui » porte maintenant sur le 2 décembre (aucune opération) ; la balance reste.
    await expect(envois).toContainText('0,00 €');
    await expect(envois.getByRole('link')).toHaveAttribute('href', '/operations?jour=2026-12-02&type=ENVOI');
    // L'en-tête de la coquille suit aussi.
    await expect(page.getByRole('banner').locator('time')).toHaveAttribute('datetime', '2026-12-02');
  });
});

test('un toast émis pendant un dialogue modal est au premier plan et annoncé dans le dialogue', async ({ page }) => {
  await page.goto('/parametres');
  await page.getByRole('button', { name: 'Exporter une sauvegarde' }).click();
  const dialogue = page.getByRole('dialog', { name: 'Exporter une sauvegarde' });
  await expect(dialogue).toBeVisible();
  // Échec simulé du téléchargement : l'erreur est signalée par un toast, dialogue toujours ouvert.
  // (Sélecteur d'enregistrement retiré : c'est le téléchargement qui doit échouer.)
  await page.evaluate(() => {
    delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    URL.createObjectURL = () => {
      throw new Error('Échec simulé');
    };
  });
  await dialogue.getByRole('button', { name: 'Exporter', exact: true }).click();

  const toast = page.getByRole('alert').filter({ hasText: 'Une erreur inattendue est survenue' });
  await expect(toast).toBeVisible();
  await expect(dialogue).toBeVisible();
  // Conteneur des toasts dans la couche supérieure, replacé au-dessus du dialogue.
  const ordre = await page.evaluate(() => {
    const conteneur = document.querySelector('[popover]');
    return { ouvert: conteneur?.matches(':popover-open') ?? false };
  });
  expect(ordre.ouvert).toBe(true);
  // Hors du dialogue modal, la page est inerte : le message est aussi annoncé dans le dialogue.
  await expect(dialogue.locator('[data-annonces="assertive"]')).toContainText('Une erreur inattendue est survenue');
});
