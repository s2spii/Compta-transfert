/**
 * Parcours 8 : verrouillage par code PIN (D-12) — activation dans les paramètres, écran de
 * verrouillage au rechargement, mauvais code refusé, bon code accepté (pavé numérique).
 */
import { expect, test } from './fixtures';

test('activer un PIN, recharger : écran de verrouillage, mauvais code refusé, bon code accepté', async ({ page }) => {
  await page.goto('/parametres');
  await page.getByRole('region', { name: 'Sécurité' }).getByRole('button', { name: 'Activer le verrouillage' }).click();
  const dialogue = page.getByRole('dialog', { name: 'Activer le verrouillage' });
  await dialogue.getByLabel('Code PIN', { exact: true }).fill('2468');
  await dialogue.getByLabel('Confirmer le code', { exact: true }).fill('2468');
  await dialogue.getByRole('button', { name: 'Activer', exact: true }).click();
  await expect(dialogue).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'Verrouillage activé' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Sécurité' })).toContainText('Activé');

  await page.reload();
  const ecran = page.getByRole('dialog', { name: 'Application verrouillée' });
  await expect(ecran).toBeVisible();
  // Rien de l'application n'est accessible derrière l'écran de verrouillage.
  await expect(page.getByRole('heading', { level: 1, name: 'Paramètres' })).toHaveCount(0);

  // Mauvais code (clavier).
  await ecran.getByLabel('Code PIN', { exact: true }).fill('1357');
  await ecran.getByRole('button', { name: 'Déverrouiller' }).click();
  await expect(ecran.getByRole('status')).toContainText(/incorrect/i);
  await expect(ecran).toBeVisible();

  // Bon code (pavé numérique à l'écran).
  const pave = ecran.getByRole('group', { name: 'Pavé numérique' });
  for (const chiffre of '2468') await pave.getByRole('button', { name: chiffre, exact: true }).click();
  await ecran.getByRole('button', { name: 'Déverrouiller' }).click();
  await expect(ecran).toBeHidden();
  await expect(page.getByRole('heading', { level: 1, name: 'Paramètres' })).toBeVisible();
});
