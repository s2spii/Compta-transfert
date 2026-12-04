/**
 * Synchronisation entre deux appareils : deux contextes de navigateur isolés (bases IndexedDB
 * séparées) face au serveur local. Lancement : `npm run e2e:synchro` (`playwright.synchro.config.ts`).
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { attendrePageChargee, saisirOperation } from './outils';

type PageAxe = ConstructorParameters<typeof AxeBuilder>[0]['page'];

const CODE_INSCRIPTION = 'e2e-code';
const MOT_DE_PASSE = 'mot-de-passe-e2e-16';
// Dérivation PBKDF2 à 600 000 itérations dans le navigateur : plusieurs secondes possibles.
const DELAI_CRYPTO = 60_000;

async function ouvrirSynchronisation(page: Page): Promise<void> {
  await page.goto('/parametres');
  await attendrePageChargee(page);
  await expect(page.getByRole('heading', { level: 2, name: 'Synchronisation' })).toBeVisible();
}

test('deux appareils : création, connexion, synchronisation hors ligne puis retour en ligne', async ({ browser }) => {
  test.setTimeout(240_000);
  const contexteA = await browser.newContext({ baseURL: 'http://localhost:4174', locale: 'fr-FR', timezoneId: 'Europe/Paris', serviceWorkers: 'block' });
  const contexteB = await browser.newContext({ baseURL: 'http://localhost:4174', locale: 'fr-FR', timezoneId: 'Europe/Paris', serviceWorkers: 'block' });
  try {
    const a = await contexteA.newPage();
    const b = await contexteB.newPage();

    // Appareil A : création du compte.
    await ouvrirSynchronisation(a);
    await a.getByRole('button', { name: 'Créer le compte de synchronisation' }).click();
    const dialogueCreation = a.getByRole('dialog', { name: 'Créer le compte de synchronisation' });
    await dialogueCreation.getByLabel('Code d’inscription').fill(CODE_INSCRIPTION);
    await dialogueCreation.getByLabel('Mot de passe', { exact: true }).fill(MOT_DE_PASSE);
    await dialogueCreation.getByLabel('Confirmer le mot de passe').fill(MOT_DE_PASSE);
    await dialogueCreation.getByRole('button', { name: 'Créer le compte', exact: true }).click();
    await expect(dialogueCreation.getByLabel('Code de secours', { exact: true })).toBeVisible({ timeout: DELAI_CRYPTO });
    await expect(dialogueCreation.getByLabel('Code de secours', { exact: true })).not.toBeEmpty();
    await dialogueCreation.getByRole('checkbox', { name: 'J’ai noté mon code de secours' }).check();
    await dialogueCreation.getByRole('button', { name: 'Fermer' }).click();
    await expect(dialogueCreation).toBeHidden();
    await expect(a.getByRole('button', { name: 'Synchroniser maintenant' })).toBeVisible();

    // Opération WU de 100 € sur A, envoyée au serveur.
    await saisirOperation(a, { operateur: 'WU', type: 'ENVOI', montant: '100' });
    await ouvrirSynchronisation(a);
    await a.getByRole('button', { name: 'Synchroniser maintenant' }).click();
    await expect(a.getByRole('status').filter({ hasText: /^À jour/ })).toBeVisible({ timeout: 30_000 });

    // Appareil B (vide) : connexion, l'opération arrive.
    await ouvrirSynchronisation(b);
    await b.getByRole('button', { name: 'Connecter cet appareil' }).click();
    const dialogueConnexion = b.getByRole('dialog', { name: 'Connecter cet appareil' });
    await dialogueConnexion.getByLabel('Mot de passe de synchronisation').fill(MOT_DE_PASSE);
    await dialogueConnexion.getByRole('button', { name: 'Connecter', exact: true }).click();
    await expect(b.getByRole('button', { name: 'Synchroniser maintenant' })).toBeVisible({ timeout: DELAI_CRYPTO });
    await b.getByRole('button', { name: 'Synchroniser maintenant' }).click();
    await b.goto('/operations');
    await attendrePageChargee(b);
    await expect(b.getByText('100,00 €').filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 });

    // B hors ligne : saisie d'un dépôt, puis retour en ligne.
    // Sans service worker, on charge la page avant de couper le réseau.
    await b.goto('/depots/nouveau');
    await expect(b.getByRole('heading', { level: 1, name: 'Nouveau dépôt' })).toBeVisible();
    await contexteB.setOffline(true);
    await b.getByRole('textbox', { name: 'Montant déposé' }).fill('40');
    await b.getByRole('button', { name: 'Enregistrer le dépôt' }).click();
    await expect(b.getByRole('status').filter({ hasText: 'Dépôt enregistré' })).toBeVisible();
    await contexteB.setOffline(false);
    await ouvrirSynchronisation(b);
    await b.getByRole('button', { name: 'Synchroniser maintenant' }).click();
    await expect(b.getByRole('status').filter({ hasText: /^À jour/ })).toBeVisible({ timeout: 30_000 });

    // A synchronise : le dépôt apparaît.
    await ouvrirSynchronisation(a);
    await a.getByRole('button', { name: 'Synchroniser maintenant' }).click();
    await expect(a.getByRole('status').filter({ hasText: /^À jour/ })).toBeVisible({ timeout: 30_000 });
    await a.goto('/depots');
    await attendrePageChargee(a);
    await expect(a.getByText('40,00 €').filter({ visible: true }).first()).toBeVisible({ timeout: 15_000 });

    // Accessibilité de la section Synchronisation (appareil connecté).
    await ouvrirSynchronisation(a);
    const resultat = await new AxeBuilder({ page: a as unknown as PageAxe })
      .include('#synchronisation')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const graves = resultat.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(graves, JSON.stringify(graves.map((v) => ({ id: v.id, noeuds: v.nodes.map((n) => n.target) })))).toEqual([]);
  } finally {
    await contexteA.close();
    await contexteB.close();
  }
});
