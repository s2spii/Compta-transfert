/**
 * Parcours 4 : import CSV (D-09) — rapport (erreur et doublon signalés), écriture en brouillon,
 * validation définitive, opérations visibles et balances à jour ; annulation complète d'un lot.
 */
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { confirmerDialogue, lignesTableau, verifierBalancesPage, verifierBalancesTableauDeBord } from './outils';

const ECHANTILLON = path.join(import.meta.dirname, '..', 'docs', 'samples', 'exemple-utf8-pointvirgule.csv');

type Fichier = string | { name: string; mimeType: string; buffer: Buffer };

function csv(nom: string, lignes: string[]): Fichier {
  return { name: nom, mimeType: 'text/csv', buffer: Buffer.from(`${lignes.join('\r\n')}\r\n`, 'utf-8') };
}

/** Choisit le fichier (sélecteur de fichiers du système), le profil, et va jusqu'à la vérification. */
async function preparerImport(page: Page, fichier: Fichier, nombreLignes: number): Promise<void> {
  await page.goto('/imports');
  await page.getByRole('combobox', { name: 'Format du fichier' }).selectOption({ label: 'Générique (FR) — modèle livré' });
  const selecteur = page.waitForEvent('filechooser');
  // La zone de dépôt est le libellé d'un champ fichier masqué : on clique son texte visible.
  await page.getByText('Choisir un fichier', { exact: true }).click();
  await (await selecteur).setFiles(fichier);
  await expect(page.getByRole('heading', { name: '2. Vérifiez la lecture du fichier' })).toBeVisible();
  await page.getByRole('button', { name: 'Continuer : choisir les colonnes' }).click();
  await page.getByRole('button', { name: `Vérifier les ${nombreLignes} lignes` }).click();
  await expect(page.getByRole('heading', { name: '4. Vérifiez les lignes' })).toBeVisible();
}

async function importerEnBrouillon(page: Page, nombre: number): Promise<void> {
  await page.getByRole('button', { name: `Importer ${nombre} opérations en brouillon` }).click();
  await expect(page.getByRole('heading', { name: '5. Import enregistré en brouillon' })).toBeVisible();
}

async function validerLot(page: Page, nombre: number): Promise<void> {
  await page.getByRole('button', { name: 'Valider définitivement' }).click();
  await confirmerDialogue(page, 'Valider définitivement cet import ?', 'Valider définitivement');
  await expect(page.getByRole('status').filter({ hasText: `Import validé : ${nombre} opération` })).toBeVisible();
}

/** Ouvre un lot depuis l'onglet « Historique » des imports. */
async function ouvrirLot(page: Page, nomFichier: string): Promise<void> {
  await page.goto('/imports');
  await page.getByRole('tab', { name: /^Historique/ }).click();
  await page.getByRole('button', { name: new RegExp(nomFichier.replaceAll('.', '\\.')) }).first().click();
  await expect(page.getByRole('dialog', { name: `Import « ${nomFichier} »` })).toBeVisible();
}

const APRES_ECHANTILLON = { WU: '-50,00 €', RIA: '-80,50 €', MG: '1 250,00 €', globale: '1 119,50 €' };

test('import de l’échantillon : rapport, brouillon, validation, puis annulation d’un autre lot', async ({ page }) => {
  await preparerImport(page, ECHANTILLON, 6);

  // Rapport de vérification : 4 prêtes, la ligne « douze » en erreur, le doublon de la ligne 2 écarté.
  await expect(page.getByRole('tab', { name: 'Prêtes 4' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Erreurs 1' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Doublons 1' })).toBeVisible();
  const lignes = lignesTableau(page, 'Lignes du fichier et résultat de la vérification');
  await expect(lignes).toHaveCount(6);
  await expect(lignes.filter({ hasText: 'Montant invalide : « douze »' })).toContainText('Erreur');
  await expect(lignes.filter({ hasText: 'Doublon certain : même MTCN que la ligne 2 du fichier.' })).toContainText('Doublon');

  // Écriture en brouillon : rien ne compte encore.
  await importerEnBrouillon(page, 4);
  await expect(page.getByRole('definition').filter({ hasText: '6 lignes : 4 importées, 1 erreur, 1 doublon écarté' })).toBeVisible();
  await verifierBalancesPage(page, { WU: '0,00 €', RIA: '0,00 €', MG: '0,00 €', globale: '0,00 €' });

  // Validation définitive depuis l'historique des imports.
  await ouvrirLot(page, 'exemple-utf8-pointvirgule.csv');
  await validerLot(page, 4);

  // Les opérations sont visibles et validées, les balances à jour.
  await page.goto('/operations?statut=validee');
  await expect(page.getByRole('main')).toContainText('1 250,00 €');
  await expect(page.getByRole('definition').filter({ hasText: /^4$/ }).first()).toBeVisible();
  await verifierBalancesTableauDeBord(page, APRES_ECHANTILLON);
  await verifierBalancesPage(page, APRES_ECHANTILLON);

  // Un autre lot, validé puis annulé : ses opérations ne comptent plus.
  await preparerImport(
    page,
    csv('releve-complementaire.csv', ['Date;Heure;Opérateur;Type;Montant;MTCN', '27/11/2026;10:00;MG;Envoi;300,00;MG-9001', '27/11/2026;11:00;WU;Envoi;75,00;1000000099']),
    2,
  );
  await importerEnBrouillon(page, 2);
  await validerLot(page, 2);
  await verifierBalancesPage(page, { WU: '25,00 €', RIA: '-80,50 €', MG: '1 550,00 €', globale: '1 494,50 €' });

  await ouvrirLot(page, 'releve-complementaire.csv');
  await page.getByRole('button', { name: 'Annuler l’import' }).click();
  await confirmerDialogue(page, 'Annuler tout cet import ?', 'Annuler l’import', 'Relevé importé par erreur');
  await expect(page.getByRole('status').filter({ hasText: 'Import annulé : 2 opérations mises à la corbeille' })).toBeVisible();

  await verifierBalancesTableauDeBord(page, APRES_ECHANTILLON);
  await verifierBalancesPage(page, APRES_ECHANTILLON);
  await page.goto('/corbeille');
  await expect(page.getByRole('main')).toContainText('300,00 €');
  await expect(page.getByRole('main')).toContainText('75,00 €');
});

test('un doublon probable importé reste en brouillon quand le lot est validé', async ({ page }) => {
  await preparerImport(page, ECHANTILLON, 6);
  await importerEnBrouillon(page, 4);
  await validerLot(page, 4);

  // Même opérateur, type et montant que la ligne MG du 25/11 à 11:05, 4 minutes plus tard, autre MTCN.
  await preparerImport(page, csv('doublon-probable.csv', ['Date;Heure;Opérateur;Type;Montant;MTCN', '25/11/2026;11:09;MG;Envoi;1 250,00;MG-0099']), 1);
  await expect(page.getByRole('tab', { name: 'À vérifier 1' })).toBeVisible();
  await page.getByRole('button', { name: /^Importer 1 opération/ }).click();
  await expect(page.getByRole('heading', { name: '5. Import enregistré en brouillon' })).toBeVisible();
  await page.getByRole('button', { name: 'Valider définitivement' }).click();
  await confirmerDialogue(page, 'Valider définitivement cet import ?', 'Valider définitivement');

  // Le doublon probable n'est pas validé d'office : il reste à vérifier et ne compte pas.
  await page.goto('/operations?statut=brouillon');
  await expect(page.getByRole('main')).toContainText('1 250,00 €');
  await verifierBalancesPage(page, APRES_ECHANTILLON);
});
