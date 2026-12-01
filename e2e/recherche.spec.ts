/**
 * Parcours 6 : recherche globale — par MTCN (avec ou sans séparateurs) et par montant.
 */
import { expect, test } from './fixtures';
import { lignesTableau, saisirOperation } from './outils';

test('retrouver une opération par MTCN et par montant', async ({ page }) => {
  await saisirOperation(page, { operateur: 'WU', type: 'ENVOI', montant: '123,45', mtcn: '555-123-4567', client: 'Awa Konaté' });
  await saisirOperation(page, { operateur: 'RIA', type: 'RECEPTION', montant: '123,45', mtcn: 'RIA-77001' });
  await saisirOperation(page, { operateur: 'MG', type: 'ENVOI', montant: '980', mtcn: '44001122' });

  await page.goto('/recherche');
  const champ = page.getByRole('searchbox', { name: 'Rechercher' });
  const resultats = lignesTableau(page, 'Opérations trouvées');

  // MTCN saisi sans ses tirets.
  await champ.fill('5551234567');
  await expect(page.getByRole('status').filter({ hasText: /résultat/ })).toHaveText(/^1 résultat \(1 opération/);
  await expect(resultats).toHaveCount(1);
  await expect(resultats.first()).toContainText('123,45 €');
  await expect(resultats.first()).toContainText('555-123-4567');
  await expect(page).toHaveURL(/q=5551234567/);

  // Montant : les deux opérations de 123,45 €, pas celle de 980 €.
  await champ.fill('123,45');
  await expect(page.getByRole('status').filter({ hasText: /résultat/ })).toHaveText(/^2 résultats \(2 opérations/);
  await expect(resultats).toHaveCount(2);
  await expect(page.getByRole('main')).not.toContainText('980,00 €');

  // Le résultat mène au détail de l'opération.
  await champ.fill('RIA-77001');
  await expect(resultats).toHaveCount(1);
  await resultats.first().getByRole('link').first().click();
  await expect(page.getByRole('heading', { level: 1, name: /^Réception du 01\/12\/2026/ })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('RIA-77001');
});
