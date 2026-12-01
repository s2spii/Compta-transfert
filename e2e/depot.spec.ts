/**
 * Parcours 3 : dépôt en banque réparti entre opérateurs → balances diminuées (D-05.6) ; le
 * numéro de compte complet n'est jamais conservé (D-12) et peut être effacé en modification.
 */
import { expect, test } from './fixtures';
import { saisirOperation, verifierBalancesPage, verifierBalancesTableauDeBord } from './outils';

test('dépôt de 100 € réparti WU 60 / RIA 40, compte masqué puis effacé', async ({ page }) => {
  await saisirOperation(page, { operateur: 'WU', type: 'ENVOI', montant: '200' });
  await saisirOperation(page, { operateur: 'RIA', type: 'ENVOI', montant: '100' });

  await page.goto('/depots/nouveau');
  await expect(page.getByRole('heading', { level: 1, name: 'Nouveau dépôt' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Montant déposé' }).fill('100');
  await page.getByRole('button', { name: 'Répartir entre plusieurs opérateurs' }).click();
  await page.getByRole('textbox', { name: 'Western Union', exact: true }).fill('60');
  await page.getByRole('textbox', { name: 'RIA', exact: true }).fill('40');
  await expect(page.getByRole('status').filter({ hasText: 'Reste à répartir' })).toContainText('0,00 €');
  await page.getByRole('textbox', { name: 'Banque' }).fill('Banque du quartier');
  const compte = page.getByRole('textbox', { name: 'Compte' });
  await compte.fill('FR76 3000 6000 0112 3456 7890 189');
  await compte.blur();
  await expect(compte).toHaveValue('•••• 0189');
  await page.getByRole('button', { name: 'Enregistrer le dépôt' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Dépôt enregistré' })).toBeVisible();
  await expect(page).toHaveURL(/\/depots$/);

  const apresDepot = { WU: '140,00 €', RIA: '60,00 €', MG: '0,00 €', globale: '200,00 €' };
  await verifierBalancesTableauDeBord(page, apresDepot);
  await verifierBalancesPage(page, apresDepot);

  // Seuls les 4 derniers caractères sont visibles, nulle part le numéro complet.
  await page.goto('/depots');
  await page.getByRole('link', { name: /01\/12\/2026/ }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Dépôt de 100,00 €' })).toBeVisible();
  const ligneCompte = page.getByRole('term').filter({ hasText: /^Compte$/ }).locator('xpath=following-sibling::dd[1]');
  await expect(ligneCompte).toHaveText('•••• 0189');
  await expect(page.locator('body')).not.toContainText('3000 6000');
  await expect(page.locator('body')).not.toContainText('34567890189');
  const enBase = await page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const requete = indexedDB.open('compta-transfert');
        requete.onsuccess = () => {
          const lecture = requete.result.transaction('depots').objectStore('depots').getAll();
          lecture.onsuccess = () => resolve(JSON.stringify(lecture.result));
          lecture.onerror = () => reject(lecture.error ?? new Error('Erreur IndexedDB'));
        };
        requete.onerror = () => reject(requete.error ?? new Error('Erreur IndexedDB'));
      }),
  );
  expect(enBase).toContain('•••• 0189');
  expect(enBase).not.toContain('3000');

  // Modification : vider le champ efface le compte enregistré.
  await page.getByRole('button', { name: 'Modifier', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Modifier le dépôt' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Compte' }).clear();
  await page.getByRole('button', { name: 'Enregistrer les modifications' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Dépôt modifié' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Dépôt de 100,00 €' })).toBeVisible();
  await expect(ligneCompte).toHaveText('—');
  // Le reste est inchangé, balances comprises.
  await expect(page.getByRole('term').filter({ hasText: /^Banque$/ }).locator('xpath=following-sibling::dd[1]')).toHaveText('Banque du quartier');
  await verifierBalancesTableauDeBord(page, apresDepot);
});
