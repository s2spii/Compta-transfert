/**
 * Revue #8 (D-19) : une journée clôturée garde ses montants figés. Une écriture datée d'avant
 * elle demande une confirmation explicite qui la nomme ; ensuite, la journée clôturée affiche
 * « Écart depuis la clôture » (et non un faux écart de rapprochement) et une alerte la signale.
 */
import { expect, test } from './fixtures';
import { carte, chargerDemo, choisirOption, confirmerDialogue } from './outils';

const ESPACES = /[\u202f\u00a0]/g;

test('écriture antérieure à une clôture : confirmation, montants figés et écart depuis la clôture', async ({ page }) => {
  await chargerDemo(page);

  // Journée clôturée du 28/11 (démonstration : constatées = calculées).
  await page.goto('/journee/2026-11-28');
  const recapWu = page.getByLabel('Récapitulatif Western Union');
  await expect(recapWu).toBeVisible();
  const avant = ((await recapWu.textContent()) ?? '').replace(ESPACES, ' ');
  expect(avant).toContain('Aucun écart');
  await expect(page.getByText(/Montants figés à la clôture/)).toBeVisible();

  // Réouverture du 26/11 puis envoi WU de 100 € daté de ce jour.
  await page.goto('/journee/2026-11-26');
  await page.getByRole('button', { name: 'Rouvrir la journée' }).click();
  await confirmerDialogue(page, 'Rouvrir cette journée ?', 'Rouvrir la journée', 'Envoi oublié ce jour-là');

  await page.goto('/operations/nouvelle?jour=2026-11-26');
  await choisirOption(page, 'Opérateur', 'Western Union');
  await choisirOption(page, 'Type d’opération', 'Envoi');
  await page.getByRole('textbox', { name: 'Montant', exact: true }).fill('100');
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Modifier une journée antérieure à une clôture ?' });
  await expect(confirmation).toContainText('Cette modification changera l’ouverture des journées clôturées suivantes : 27/11/2026, 28/11/2026, 29/11/2026.');
  await confirmation.getByRole('button', { name: 'Enregistrer quand même' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Opération enregistrée' })).toBeVisible();

  // La journée clôturée du 28/11 n'a pas bougé : pas de faux écart, mais l'écart depuis la clôture.
  await page.goto('/journee/2026-11-28');
  await expect(recapWu).toBeVisible();
  expect(((await recapWu.textContent()) ?? '').replace(ESPACES, ' ')).toBe(avant);
  const ecart = page.getByRole('note', { name: 'Écart depuis la clôture' });
  await expect(ecart).toContainText(/Écart depuis la clôture : \+100,00\s€/);
  await expect(ecart).toContainText('Western Union +100,00');
  await expect(ecart).toContainText('montants figés à la clôture');

  // Alerte « Journée clôturée modifiée » sur le tableau de bord, menant à la première journée touchée.
  await page.goto('/');
  const alertes = carte(page, /^Alertes/);
  await expect(alertes.getByRole('list')).toBeVisible();
  const plus = alertes.getByRole('button', { name: /Voir les \d+ autres alertes/ });
  if (await plus.isVisible()) await plus.click();
  const alerte = alertes.getByRole('link', { name: /journée clôturée du 27\/11\/2026 a changé depuis sa clôture/i });
  await expect(alerte).toHaveAttribute('href', '/journee/2026-11-27');
  await expect(alerte).toContainText('Journée clôturée modifiée');

  // Réouverture puis re-clôture du 28/11 : nouveaux montants figés, plus d'écart depuis la clôture.
  await page.goto('/journee/2026-11-28');
  await page.getByRole('button', { name: 'Rouvrir la journée' }).click();
  await confirmerDialogue(page, 'Rouvrir cette journée ?', 'Rouvrir la journée', 'Prise en compte de l’envoi du 26/11');
  await page.getByRole('button', { name: 'Clôturer la journée' }).click();
  await confirmerDialogue(page, 'Clôturer cette journée ?', 'Clôturer la journée');
  await expect(page.getByRole('note', { name: 'Écart depuis la clôture' })).toHaveCount(0);
  await expect(page.getByText(/Montants figés à la clôture/)).toBeVisible();
});
