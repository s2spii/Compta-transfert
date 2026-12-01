/**
 * Parcours 5 : suppression logique → corbeille → restauration, chaque action tracée dans le
 * journal d'audit (append-only) et dans l'historique de l'opération.
 */
import { expect, test } from './fixtures';
import { confirmerDialogue, ligneVisible, saisirOperation, verifierBalancesTableauDeBord } from './outils';

test('supprimer une opération, la restaurer depuis la corbeille ; l’audit trace les deux actions', async ({ page }) => {
  await saisirOperation(page, { operateur: 'MG', type: 'ENVOI', montant: '75,50', mtcn: '12345678' });
  await verifierBalancesTableauDeBord(page, { WU: '0,00 €', RIA: '0,00 €', MG: '75,50 €', globale: '75,50 €' });

  await page.goto('/operations');
  await ligneVisible(page, 'MoneyGram').getByRole('link').first().click();
  await page.getByRole('button', { name: 'Supprimer', exact: true }).click();
  await confirmerDialogue(page, 'Supprimer cette opération ?', 'Supprimer');
  await expect(page.getByRole('status').filter({ hasText: 'Opération supprimée' })).toBeVisible();
  await expect(page).toHaveURL(/\/operations$/);
  await verifierBalancesTableauDeBord(page, { WU: '0,00 €', RIA: '0,00 €', MG: '0,00 €', globale: '0,00 €' });

  // Dans la corbeille.
  await page.goto('/corbeille');
  const operations = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Opérations (1)' }) });
  await expect(operations).toContainText('75,50 €');
  await operations.getByRole('button', { name: /^Restaurer l’opération du 01\/12\/2026/ }).filter({ visible: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Opération restaurée' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('La corbeille est vide');
  await verifierBalancesTableauDeBord(page, { WU: '0,00 €', RIA: '0,00 €', MG: '75,50 €', globale: '75,50 €' });

  // Journal d'audit : création, mise à la corbeille, restauration (du plus récent au plus ancien).
  await page.goto('/audit?entite=operation');
  const entrees = page.getByRole('list', { name: 'Entrées du journal' }).getByRole('listitem');
  await expect(entrees).toHaveCount(3);
  await expect(entrees.nth(0)).toContainText('Restauration');
  await expect(entrees.nth(0)).toContainText('MoneyGram, envoi de 75,50 €');
  await expect(entrees.nth(1)).toContainText('Mise à la corbeille');
  await expect(entrees.nth(2)).toContainText('Création');

  // Le détail avant / après de la suppression est consultable.
  await entrees.nth(1).getByRole('button', { name: 'Voir le détail' }).click();
  await expect(entrees.nth(1).getByRole('button', { name: 'Masquer le détail' })).toHaveAttribute('aria-expanded', 'true');

  // L'historique de l'opération reprend les mêmes actions.
  await page.goto('/operations');
  await ligneVisible(page, 'MoneyGram').getByRole('link').first().click();
  const historique = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Historique' }) });
  await expect(historique).toContainText('Restauration');
  await expect(historique).toContainText('Mise à la corbeille');
  await expect(historique).toContainText('Création');
});
