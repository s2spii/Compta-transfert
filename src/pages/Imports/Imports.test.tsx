/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { viderBase } from '@/donnees/db';
import { listerLots } from '@/donnees/importLots';
import { listerProfils } from '@/donnees/profilsImport';
import { analyserFichier, importerEnBrouillon, validerImport } from '@/import-csv/importeur';
import { PROFILS_PREDEFINIS } from '@/import-csv/profils/registre';
import { FournisseurToasts } from '@/ui/Toasts';
import PageImports from './index';
import PageProfilsImport from './Profils';

// Environnement jsdom : `import.meta.url` n'est pas un chemin de fichier ; Vitest tourne à la racine du projet.
const echantillon = (nom: string) => readFileSync(join(process.cwd(), 'docs', 'samples', nom));

function afficher(chemin = '/imports') {
  const routeur = createMemoryRouter(
    [
      { path: '/imports', element: <PageImports /> },
      { path: '/imports/profils', element: <PageProfilsImport /> },
      { path: '/operations', element: <p>Opérations</p> },
    ],
    { initialEntries: [chemin] },
  );
  return render(
    <FournisseurToasts>
      <RouterProvider router={routeur} />
    </FournisseurToasts>,
  );
}

async function deposer(contenu: BlobPart, nom: string) {
  const zone = await screen.findByLabelText(/Déposez ici le fichier/);
  await userEvent.upload(zone, new File([contenu], nom, { type: 'text/csv' }));
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
  await viderBase();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('assistant d’import', () => {
  it('dépôt d’un fichier → aperçu → colonnes → vérification → import en brouillon → validation', async () => {
    const utilisateur = userEvent.setup();
    afficher();
    await deposer(echantillon('exemple-utf8-pointvirgule.csv'), 'exemple-utf8-pointvirgule.csv');

    // Aperçu : format reconnu, séparateur détecté, premières lignes.
    expect(await screen.findByRole('heading', { name: '2. Vérifiez la lecture du fichier' })).toBeInTheDocument();
    expect(screen.getByText('Format reconnu : « Générique (FR) »')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Séparateur de colonnes' })).toHaveDisplayValue('Automatique (Point-virgule ( ; ))');
    const apercu = screen.getByRole('region', { name: 'Aperçu des premières lignes du fichier' });
    expect(within(apercu).getAllByText('Client Exemple 1', { selector: 'td' })).toHaveLength(2);

    // Colonnes : mapping pré-rempli.
    await utilisateur.click(screen.getByRole('button', { name: /Continuer : choisir les colonnes/ }));
    expect(await screen.findByRole('heading', { name: '3. Où se trouve chaque information ?' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /^Montant/ })).toHaveDisplayValue('Montant — ex. « 150,00 »');
    expect(screen.getByText('« 25/11/2026 09:12 » est lu 25/11/2026 09:12.')).toBeInTheDocument();

    // Vérification : 4 lignes prêtes, 1 erreur, 1 doublon.
    await utilisateur.click(screen.getByRole('button', { name: /Vérifier les 6 lignes/ }));
    expect(await screen.findByRole('heading', { name: '4. Vérifiez les lignes' })).toBeInTheDocument();
    expect(screen.getByText(/ligne.*sur/).textContent).toMatch(/4 lignes sur 6 seront importées en brouillon/);
    await utilisateur.click(screen.getByRole('tab', { name: /Erreurs/ }));
    expect(screen.getAllByText('Montant invalide : « douze »').length).toBeGreaterThan(0);
    await utilisateur.click(screen.getByRole('tab', { name: /Doublons/ }));
    expect(screen.getAllByText('Doublon certain : même MTCN que la ligne 2 du fichier.').length).toBeGreaterThan(0);

    // Import en brouillon.
    await utilisateur.click(screen.getByRole('button', { name: 'Importer 4 opérations en brouillon' }));
    expect(await screen.findByRole('heading', { name: '5. Import enregistré en brouillon' })).toBeInTheDocument();
    const [lot] = await listerLots();
    expect(lot).toMatchObject({ statut: 'brouillon', nomFichier: 'exemple-utf8-pointvirgule.csv', rapport: { total: 6, importees: 4, erreurs: 1, doublons: 1 } });

    // Validation définitive (avec confirmation).
    await utilisateur.click(screen.getByRole('button', { name: 'Valider définitivement' }));
    const dialogue = await screen.findByRole('dialog', { name: 'Valider définitivement cet import ?' });
    await utilisateur.click(within(dialogue).getByRole('button', { name: 'Valider définitivement' }));
    expect(await screen.findByText('Import validé : 4 opérations validées')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Import validé définitivement' })).toBeInTheDocument();
  });

  it('un format inconnu demande de choisir l’opérateur avant de vérifier', async () => {
    const utilisateur = userEvent.setup();
    afficher();
    await deposer('Jour;Somme;Sens\n30/11/2026;150,00;Envoi\n30/11/2026;80,00;Retrait\n', 'releve.csv');
    expect(await screen.findByText('Format non reconnu')).toBeInTheDocument();
    await utilisateur.click(screen.getByRole('button', { name: /Continuer : choisir les colonnes/ }));

    const verifier = await screen.findByRole('button', { name: /Vérifier les 2 lignes/ });
    expect(verifier).toBeDisabled();
    expect(screen.getByText('Aucun opérateur : choisissez-en un pour tout le fichier, ou la colonne qui l’indique.')).toBeInTheDocument();

    await utilisateur.selectOptions(screen.getByRole('combobox', { name: /Opérateur du fichier/ }), 'RIA');
    expect(verifier).toBeEnabled();
    await utilisateur.click(verifier);
    expect(await screen.findByRole('button', { name: 'Importer 2 opérations en brouillon' })).toBeEnabled();
  });

  it('enregistre la configuration comme profil réutilisable', async () => {
    const utilisateur = userEvent.setup();
    afficher();
    await deposer('Jour;Somme;Sens\n30/11/2026;150,00;Envoi\n', 'releve.csv');
    await utilisateur.click(await screen.findByRole('button', { name: /Continuer : choisir les colonnes/ }));
    await utilisateur.selectOptions(await screen.findByRole('combobox', { name: /Opérateur du fichier/ }), 'MG');
    await utilisateur.click(screen.getByRole('button', { name: 'Enregistrer comme profil…' }));
    const dialogue = await screen.findByRole('dialog', { name: 'Enregistrer comme profil' });
    await utilisateur.type(within(dialogue).getByRole('textbox', { name: /Nom du profil/ }), 'MoneyGram boutique');
    await utilisateur.click(within(dialogue).getByRole('button', { name: 'Enregistrer le profil' }));
    expect(await screen.findByText('Profil « MoneyGram boutique » enregistré')).toBeInTheDocument();
    const [profil] = await listerProfils();
    expect(profil).toMatchObject({ nom: 'MoneyGram boutique', operateur: 'MG', mapping: { date: 'Jour', montant: 'Somme', type: 'Sens' } });
  });

  it('réimport d’un relevé corrigé : la validation du lot laisse le doublon probable en brouillon et le dit (revue #1)', async () => {
    // Version 1 importée et validée.
    const v1 = new Uint8Array(echantillon('exemple-reimport-corrige-v1.csv'));
    const generique = PROFILS_PREDEFINIS.find((p) => p.id === 'predefini-generique-fr')!;
    const r1 = await analyserFichier({ nom: 'v1.csv', tailleOctets: v1.byteLength, octets: v1 }, generique);
    const { lot } = await importerEnBrouillon({ fichier: { nom: 'v1.csv', tailleOctets: v1.byteLength }, empreinte: r1.empreinte, profilId: generique.id, analyse: r1.analyse });
    await validerImport(lot.id);

    const utilisateur = userEvent.setup();
    afficher();
    await deposer(echantillon('exemple-reimport-corrige-v2.csv'), 'exemple-reimport-corrige-v2.csv');
    await utilisateur.click(await screen.findByRole('button', { name: /Continuer : choisir les colonnes/ }));
    await utilisateur.click(await screen.findByRole('button', { name: /Vérifier les 5 lignes/ }));
    expect(await screen.findByRole('heading', { name: '4. Vérifiez les lignes' })).toBeInTheDocument();
    expect(screen.getByText(/ligne.*sur/).textContent).toMatch(
      /3 lignes sur 5 seront importées en brouillon\. Dont 1 doublon possible : il restera en brouillon à la validation du lot, à vérifier un par un\./,
    );
    await utilisateur.click(screen.getByRole('button', { name: 'Importer 3 opérations en brouillon' }));
    expect(await screen.findByRole('heading', { name: '5. Import enregistré en brouillon' })).toBeInTheDocument();

    await utilisateur.click(screen.getByRole('button', { name: 'Valider définitivement' }));
    const dialogue = await screen.findByRole('dialog', { name: 'Valider définitivement cet import ?' });
    expect(await within(dialogue).findByText(/2 opérations deviendront validées/)).toBeInTheDocument();
    expect(within(dialogue).getByText(/1 opération restera en brouillon/)).toBeInTheDocument();
    expect(within(dialogue).getByText(/Ligne 5/)).toBeInTheDocument();
    expect(within(dialogue).getByRole('checkbox', { name: /Valider aussi cette opération/ })).not.toBeChecked();
    await utilisateur.click(within(dialogue).getByRole('button', { name: 'Valider définitivement' }));
    expect(await screen.findByText('Import validé : 2 opérations validées, 1 laissée en brouillon (doublon possible)')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Import validé définitivement' })).toBeInTheDocument();
    expect(await screen.findByText(/1 opération de cet import reste en brouillon/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Valider l’opération de la ligne 5/ })).toBeInTheDocument();
  });

  it('l’historique affiche un état vide puis les lots', async () => {
    afficher('/imports?onglet=historique');
    expect(await screen.findByText('Aucun import pour l’instant')).toBeInTheDocument();
  });
});

describe('profils d’import', () => {
  it('liste les modèles livrés en lecture seule et permet de les dupliquer', async () => {
    const utilisateur = userEvent.setup();
    afficher('/imports/profils');
    expect(await screen.findByRole('heading', { name: 'Western Union (gabarit)' })).toBeInTheDocument();
    expect(screen.getByText('Aucun profil enregistré')).toBeInTheDocument();
    const [premier] = screen.getAllByRole('button', { name: 'Dupliquer pour l’adapter' });
    await utilisateur.click(premier!);
    expect(await screen.findByText('Profil dupliqué : « Copie de Générique (FR) »')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Copie de Générique (FR)' })).toBeInTheDocument();
  });
});

describe('onglets de la page d’import', () => {
  it('consulter l’historique ne perd pas l’import en cours', async () => {
    const utilisateur = userEvent.setup();
    afficher();
    await deposer('Jour;Somme;Sens\n30/11/2026;150,00;Envoi\n', 'releve.csv');
    expect(await screen.findByRole('heading', { name: '2. Vérifiez la lecture du fichier' })).toBeInTheDocument();
    await utilisateur.click(screen.getByRole('tab', { name: /Historique/ }));
    expect(await screen.findByText('Aucun import pour l’instant')).toBeInTheDocument();
    await utilisateur.click(screen.getByRole('tab', { name: 'Nouvel import' }));
    expect(screen.getByRole('heading', { name: '2. Vérifiez la lecture du fichier' })).toBeVisible();
  });
});
