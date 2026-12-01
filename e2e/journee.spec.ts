/**
 * Parcours 2 : journée — balance constatée ≠ calculée → écart et alerte, clôture, verrou des
 * opérations du jour, réouverture justifiée, historique et journal d'audit (D-05, D-07).
 */
import { expect, test } from './fixtures';
import { carte, chargerDemo, confirmerDialogue, ligneVisible, saisirOperation } from './outils';

test('écart, alerte, clôture, modification refusée, réouverture justifiée et audit', async ({ page }) => {
  await saisirOperation(page, { operateur: 'WU', type: 'ENVOI', montant: '100' });

  // Balance constatée de 90 € pour 100 € calculés : écart de −10 €.
  await page.goto('/journee');
  const recap = page.getByRole('region', { name: 'Récapitulatif par opérateur' });
  const carteWU = recap.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Western Union', exact: true }) });
  await expect(carteWU.getByRole('definition').filter({ hasText: '100,00 €' }).first()).toBeVisible();
  await carteWU.getByRole('textbox', { name: 'Balance constatée Western Union' }).fill('90');
  await page.getByRole('button', { name: 'Enregistrer les balances constatées' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Balances constatées enregistrées' })).toBeVisible();
  await expect(carteWU).toContainText('Écart à vérifier : -10,00 €');

  // Alerte au tableau de bord.
  await page.goto('/');
  await expect(page.getByRole('link', { name: /Critique Écart de rapprochement Écart de rapprochement le 01\/12\/2026 : Western Union -10,00 €/ })).toBeVisible();
  await expect(page.getByRole('link', { name: '1 écart' })).toHaveAttribute('href', '/journee/2026-12-01');

  // Clôture.
  await page.goto('/journee');
  await page.getByRole('button', { name: 'Clôturer la journée' }).click();
  const dialogueCloture = page.getByRole('dialog', { name: 'Clôturer cette journée ?' });
  await expect(dialogueCloture).toContainText('Écarts de rapprochement au-delà de la tolérance');
  await confirmerDialogue(page, 'Clôturer cette journée ?', 'Clôturer la journée');
  await expect(page.getByRole('status').filter({ hasText: 'Journée clôturée' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Navigation de date' })).toContainText('Clôturée');
  await expect(page.getByText('Journée clôturée : les balances constatées sont en lecture seule.')).toBeVisible();

  // Une modification d'une opération du jour est refusée.
  await ligneVisible(carte(page, 'Opérations du jour (1)'), '100,00 €').getByRole('link').first().click();
  await expect(page.getByRole('heading', { level: 1, name: /^Envoi du 01\/12\/2026/ })).toBeVisible();
  await page.getByRole('button', { name: 'Modifier', exact: true }).click();
  await page.getByRole('textbox', { name: 'Montant', exact: true }).fill('120');
  await page.getByRole('button', { name: 'Enregistrer les modifications' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'est clôturée' })).toBeVisible();
  await page.getByRole('button', { name: 'Annuler la modification' }).click();
  await expect(page.getByRole('main')).toContainText('100,00 €');

  // Réouverture justifiée.
  await page.goto('/journee');
  await page.getByRole('button', { name: 'Rouvrir la journée' }).click();
  await confirmerDialogue(page, 'Rouvrir cette journée ?', 'Rouvrir la journée', 'Correction du montant de l’envoi');
  await expect(page.getByRole('status').filter({ hasText: 'Journée rouverte' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Navigation de date' })).toContainText('Ouverte');

  const historique = page.getByRole('heading', { name: 'Historique des clôtures et réouvertures' }).locator('..');
  await expect(historique.getByRole('listitem')).toHaveCount(2);
  await expect(historique.getByRole('listitem').first()).toContainText('Réouverture');
  await expect(historique.getByRole('listitem').first()).toContainText('Justification : Correction du montant de l’envoi');
  await expect(historique.getByRole('listitem').nth(1)).toContainText('Clôture');

  // Journal d'audit : la réouverture et sa justification sont tracées.
  await page.goto('/audit?action=reouverture');
  const entrees = page.getByRole('list', { name: 'Entrées du journal' }).getByRole('listitem');
  await expect(entrees).toHaveCount(1);
  await expect(entrees.first()).toContainText('Réouverture de la journée du 01/12/2026 : Correction du montant de l’envoi');
  await page.goto('/audit?action=cloture');
  await expect(page.getByRole('list', { name: 'Entrées du journal' }).getByRole('listitem')).toHaveCount(1);
});

test('sur mobile, les opérations du jour tiennent sur une ligne dense avec actions repliées', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Présentation propre au mobile (tableau sur PC)');
  await chargerDemo(page);
  await page.goto('/journee');
  const liste = page.getByRole('list', { name: 'Opérations du jour' });
  const lignes = liste.getByRole('listitem');
  await expect(lignes.first()).toBeVisible();
  const nombre = await lignes.count();
  expect(nombre).toBeGreaterThanOrEqual(8);
  for (let i = 0; i < nombre; i++) {
    const boite = await lignes.nth(i).boundingBox();
    expect(boite?.height, `hauteur de la ligne ${i + 1}`).toBeLessThanOrEqual(80);
  }
  // Heure, opérateur, type, montant et statut sont visibles sans rien déplier.
  const brouillon = lignes.filter({ hasText: 'Brouillon' });
  await expect(brouillon).toHaveCount(1);
  await expect(brouillon.getByRole('link')).toContainText(/\d\d:\d\d/);
  await expect(brouillon.getByRole('link')).toContainText('RIA');
  await expect(brouillon.getByRole('link')).toContainText('Réception');
  await expect(brouillon.getByRole('link')).toContainText('120,00 €');

  // Les actions sont repliées derrière « ⋯ ».
  const valider = brouillon.getByRole('button', { name: /^Valider l’opération/ });
  await expect(valider).toBeHidden();
  const plus = brouillon.getByRole('button', { name: /^Actions : Réception RIA de/ });
  await expect(plus).toHaveAttribute('aria-expanded', 'false');
  await plus.click();
  await expect(plus).toHaveAttribute('aria-expanded', 'true');
  await valider.click();
  await expect(page.getByRole('status').filter({ hasText: 'Opération validée' })).toBeVisible();
  await expect(lignes.filter({ hasText: 'Brouillon' })).toHaveCount(0);
});
