/**
 * Parcours 7 : fonctionnement hors ligne (D-11). Après un premier chargement en ligne et
 * l'activation du service worker, l'application se recharge, navigue et enregistre sans réseau.
 */
import { expect, test } from './fixtures';
import { naviguerVers, saisirOperation, verifierBalancesTableauDeBord } from './outils';

test.use({ serviceWorkers: 'allow' });

test('rechargement, navigation et saisie sans réseau après le premier chargement', async ({ page, context, isMobile }) => {
  test.skip(isMobile, 'Le service worker et le cache ne dépendent pas de la taille d’écran : un seul projet suffit.');

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Tableau de bord' })).toBeVisible();
  // Service worker actif et précache terminé (annonce « prête à fonctionner hors ligne »).
  // `ready` se résout dès qu'un worker est « actif », éventuellement encore en cours d'activation.
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state)).toBe('activated');
  await expect(page.getByRole('status').filter({ hasText: 'Application prête à fonctionner hors ligne.' })).toBeVisible({ timeout: 15_000 });

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Tableau de bord' })).toBeVisible();
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  await expect(page.getByRole('status').filter({ hasText: 'Hors ligne' }).first()).toBeVisible();

  // Navigation interne (pages chargées à la demande, depuis le cache).
  for (const [libelle, titre] of [
    ['Journée', 'Journée'],
    ['Balances', 'Balances'],
    ['Dépôts', 'Dépôts en banque'],
    ['Imports', 'Imports CSV'],
    ['Paramètres', 'Paramètres'],
  ] as const) {
    await naviguerVers(page, libelle, false);
    await expect(page.getByRole('heading', { level: 1, name: titre })).toBeVisible();
  }
  // Navigation directe (requête de navigation servie par le service worker).
  await page.goto('/recherche');
  await expect(page.getByRole('heading', { level: 1, name: 'Recherche' })).toBeVisible();

  // Saisie hors ligne : enregistrée et comptée.
  await saisirOperation(page, { operateur: 'RIA', type: 'ENVOI', montant: '123,45' });
  await verifierBalancesTableauDeBord(page, { WU: '0,00 €', RIA: '123,45 €', MG: '0,00 €', globale: '123,45 €' });

  // Toujours là après un nouveau rechargement hors ligne.
  await page.reload();
  await expect(page.getByRole('main')).toContainText('123,45 €');
});
