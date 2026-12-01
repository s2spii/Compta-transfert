/**
 * Parcours 9 : sauvegarde JSON (téléchargement) puis restauration du fichier exporté (D-11) :
 * les données métier retrouvent exactement leur état au moment de l'export.
 */
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { chargerDemo, saisirOperation } from './outils';

const TABLES_METIER = ['operations', 'depots', 'journees', 'importLots', 'profilsImport'] as const;

/** Contenu des tables métier (triées par clé), lu directement dans IndexedDB. */
function lireTablesMetier(page: Page): Promise<Record<string, unknown[]>> {
  return page.evaluate(
    (tables) =>
      new Promise<Record<string, unknown[]>>((resolve, reject) => {
        const ouverture = indexedDB.open('compta-transfert');
        ouverture.onerror = () => reject(ouverture.error ?? new Error('Erreur IndexedDB'));
        ouverture.onsuccess = () => {
          const transaction = ouverture.result.transaction([...tables], 'readonly');
          const resultat: Record<string, unknown[]> = {};
          for (const table of tables) {
            const lecture = transaction.objectStore(table).getAll();
            lecture.onsuccess = () => {
              resultat[table] = lecture.result as unknown[];
            };
          }
          transaction.oncomplete = () => {
            ouverture.result.close();
            resolve(resultat);
          };
          transaction.onerror = () => reject(transaction.error ?? new Error('Erreur IndexedDB'));
        };
      }),
    [...TABLES_METIER],
  );
}

test('export JSON puis restauration du fichier : données identiques', async ({ page }, infoTest) => {
  // Sans sélecteur d'enregistrement (Firefox, Safari, mobile) : téléchargement puis confirmation (revue #19).
  await page.addInitScript(() => {
    delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
  await chargerDemo(page);
  const avant = await lireTablesMetier(page);
  expect(avant.operations?.length).toBeGreaterThan(100);

  // Export JSON (événement de téléchargement).
  await page.goto('/parametres');
  await page.getByRole('button', { name: 'Exporter une sauvegarde' }).click();
  const dialogueExport = page.getByRole('dialog', { name: 'Exporter une sauvegarde' });
  await dialogueExport.getByText('Fichier JSON', { exact: true }).click();
  const telechargement = page.waitForEvent('download');
  await dialogueExport.getByRole('button', { name: 'Exporter', exact: true }).click();
  const fichier = await telechargement;
  expect(fichier.suggestedFilename()).toMatch(/^sauvegarde.*\.json$/);
  const chemin = infoTest.outputPath(fichier.suggestedFilename());
  await fichier.saveAs(chemin);
  // La date de dernière sauvegarde n'est enregistrée qu'après confirmation.
  await expect(dialogueExport.getByText('Le fichier a-t-il bien été enregistré ?')).toBeVisible();
  await dialogueExport.getByRole('button', { name: 'Oui, il est enregistré' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Sauvegarde exportée' })).toBeVisible();

  // Les données changent après l'export…
  await saisirOperation(page, { operateur: 'MG', type: 'ENVOI', montant: '999' });
  expect((await lireTablesMetier(page)).operations?.length).toBe((avant.operations?.length ?? 0) + 1);

  // … puis la restauration du fichier remplace tout.
  await page.goto('/parametres');
  const selecteur = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Restaurer une sauvegarde' }).click();
  // Contenu transmis directement : Chromium ignore silencieusement un chemin de fichier
  // contenant des caractères accentués (le dossier de sortie reprend le titre du test).
  await (await selecteur).setFiles({ name: fichier.suggestedFilename(), mimeType: 'application/json', buffer: await readFile(chemin) });
  const dialogue = page.getByRole('dialog', { name: 'Restaurer une sauvegarde' });
  await expect(dialogue.getByRole('table')).toContainText('Opérations');
  await dialogue.getByText('J’ai compris : remplacer les données actuelles').click();
  await dialogue.getByRole('button', { name: 'Remplacer les données' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Sauvegarde restaurée' })).toBeVisible();

  const apres = await lireTablesMetier(page);
  const parCle = (liste: unknown[] | undefined) =>
    [...(liste ?? [])].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  for (const table of TABLES_METIER) expect(parCle(apres[table]), table).toEqual(parCle(avant[table]));
  await page.goto('/');
  await expect(page.getByRole('main')).not.toContainText('999,00 €');
});

test('avec le sélecteur d’enregistrement : la date de sauvegarde n’est mise à jour qu’après écriture du fichier (revue #19)', async ({ page }) => {
  // Sélecteur simulé : l'écriture échoue d'abord (disque plein), puis réussit.
  await page.addInitScript(() => {
    const etat = window as unknown as { ecritures: number; echecs: number; contenu: string };
    etat.ecritures = 0;
    etat.echecs = 1;
    (window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = () =>
      Promise.resolve({
        createWritable: () =>
          Promise.resolve({
            write: async (blob: Blob) => {
              if (etat.echecs > 0) {
                etat.echecs -= 1;
                throw new DOMException('Espace disque insuffisant', 'QuotaExceededError');
              }
              etat.contenu = await blob.text();
              etat.ecritures += 1;
            },
            close: () => Promise.resolve(),
            abort: () => Promise.resolve(),
          }),
      });
  });
  await chargerDemo(page);
  await page.goto('/parametres');
  const sauvegarde = page.getByRole('region', { name: 'Sauvegarde' });
  await expect(sauvegarde.getByText(/aucune sauvegarde n’a encore été exportée/i)).toBeVisible();

  await page.getByRole('button', { name: 'Exporter une sauvegarde' }).click();
  const dialogue = page.getByRole('dialog', { name: 'Exporter une sauvegarde' });
  await dialogue.getByText('Fichier JSON', { exact: true }).click();
  await dialogue.getByRole('button', { name: 'Exporter', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: /erreur|espace/i }).first()).toBeVisible();
  await expect(sauvegarde.getByText(/aucune sauvegarde n’a encore été exportée/i)).toBeVisible();

  await dialogue.getByRole('button', { name: 'Exporter', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Sauvegarde exportée' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { ecritures: number }).ecritures)).toBe(1);
  expect(await page.evaluate(() => JSON.parse((window as unknown as { contenu: string }).contenu) as { meta: { format: string } })).toMatchObject({
    meta: { format: 'compta-transfert-sauvegarde' },
  });
  await expect(sauvegarde.getByText(/aucune sauvegarde n’a encore été exportée/i)).toHaveCount(0);
});

test('retrait des données de démonstration : seules les données réelles restent (revue #14)', async ({ page }) => {
  await chargerDemo(page);
  await saisirOperation(page, { operateur: 'MG', type: 'ENVOI', montant: '42' });
  await page.goto('/parametres');
  const demo = page.getByRole('region', { name: 'Données de démonstration' });
  await demo.getByRole('button', { name: 'Retirer les données de démonstration' }).click();
  const dialogue = page.getByRole('dialog', { name: 'Retirer les données de démonstration ?' });
  await expect(dialogue).toContainText('Vos opérations et dépôts réels ne sont pas touchés');
  await dialogue.getByRole('button', { name: 'Retirer définitivement' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Données de démonstration retirées' })).toBeVisible();
  const tables = await lireTablesMetier(page);
  expect(tables.operations).toHaveLength(1);
  expect(tables.operations?.[0]).toMatchObject({ operateur: 'MG', montantCentimes: 4_200 });
  expect(tables.depots).toHaveLength(0);
  expect(tables.journees).toHaveLength(0);
  await expect(demo).toContainText('Indisponible');
});
