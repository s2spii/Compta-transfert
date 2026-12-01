/**
 * Parcours 1 : saisie d'opérations → balances (tableau de bord et `/balances`) → annulation.
 * Règles D-05 : ENVOI augmente la balance due, RÉCEPTION la diminue ; une opération annulée
 * ne compte plus.
 */
import { expect, test } from './fixtures';
import { confirmerDialogue, ligneVisible, saisirOperation, verifierBalancesPage, verifierBalancesTableauDeBord } from './outils';

test('saisie d’un envoi et d’une réception, balances, puis annulation de l’envoi', async ({ page }) => {
  await saisirOperation(page, { operateur: 'WU', type: 'ENVOI', montant: '150' });
  await saisirOperation(page, { operateur: 'RIA', type: 'RECEPTION', montant: '40' });

  const apresSaisie = { WU: '150,00 €', RIA: '-40,00 €', MG: '0,00 €', globale: '110,00 €' };
  await verifierBalancesTableauDeBord(page, apresSaisie);
  await verifierBalancesPage(page, apresSaisie);

  // Annulation de l'envoi depuis sa page de détail (motif obligatoire).
  await page.goto('/operations');
  await ligneVisible(page, 'Western Union').getByRole('link').first().click();
  await expect(page.getByRole('heading', { level: 1, name: /^Envoi du / })).toBeVisible();
  await page.getByRole('button', { name: 'Annuler l’opération' }).click();
  await confirmerDialogue(page, 'Annuler cette opération ?', 'Annuler l’opération', 'Erreur de saisie');
  await expect(page.getByRole('status').filter({ hasText: 'Opération annulée' })).toBeVisible();
  // Le motif est affiché dans la fiche, à côté de son libellé.
  await expect(page.getByRole('term').filter({ hasText: 'Motif d’annulation' }).locator('xpath=following-sibling::dd[1]')).toHaveText('Erreur de saisie');

  const apresAnnulation = { WU: '0,00 €', RIA: '-40,00 €', MG: '0,00 €', globale: '-40,00 €' };
  await verifierBalancesTableauDeBord(page, apresAnnulation);
  await verifierBalancesPage(page, apresAnnulation);
});
