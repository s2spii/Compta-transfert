import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, viderBase } from '@/donnees/db';
import { PROFILS_PREDEFINIS } from '@/import-csv/profils/registre';
import { formatDateAPreciser, useAssistantImport } from './useAssistantImport';

const fichier = (contenu: string, nom = 'releve.csv') => new File([contenu], nom, { type: 'text/csv' });

const RELEVE = [
  'Date;Heure;Opérateur;Type;Montant;Frais;MTCN',
  '29/11/2026;10:00;WU;Envoi;-150,00;;1000000001',
  '29/11/2026;10:30;WU;Envoi;80,00;;1000000002',
  '29/11/2026;11:00;WU;Envoi;80,00;;1000000002',
].join('\n');

beforeEach(async () => {
  await viderBase();
});

async function preparer(contenu = RELEVE) {
  const rendu = renderHook(() => useAssistantImport());
  await act(() => rendu.result.current.actions.deposerFichier(fichier(contenu), PROFILS_PREDEFINIS));
  await act(() => rendu.result.current.actions.verifier());
  await act(() => rendu.result.current.actions.appliquerCorrections({ 2: { type: 'RECEPTION', montantCentimes: 15_000 } }));
  await act(() => rendu.result.current.actions.basculerForcage(4));
  expect(rendu.result.current.etat.corrections).toEqual({ 2: { type: 'RECEPTION', montantCentimes: 15_000 } });
  expect(rendu.result.current.etat.forcerLignes).toEqual([4]);
  expect(rendu.result.current.etat.avis).toBeNull();
  return rendu;
}

describe('assistant d’import — corrections et réglages (revue #12)', () => {
  it('changer une colonne réinitialise les corrections et les lignes forcées, avec un message', async () => {
    const { result } = await preparer();
    act(() => result.current.actions.modifierIndice('montant', 5));
    expect(result.current.etat.corrections).toEqual({});
    expect(result.current.etat.forcerLignes).toEqual([]);
    expect(result.current.etat.avis).toBe('Les corrections ont été réinitialisées : les réglages ont changé depuis.');
  });

  it('changer un réglage de lecture (lignes à ignorer) les réinitialise aussi', async () => {
    const { result } = await preparer();
    await act(() => result.current.actions.modifierLecture({ lignesAIgnorer: 1 }));
    expect(result.current.etat.corrections).toEqual({});
    expect(result.current.etat.forcerLignes).toEqual([]);
    expect(result.current.etat.avis).toMatch(/réinitialisées/);
  });

  it('changer un réglage de conversion (séparateur décimal) les réinitialise aussi', async () => {
    const { result } = await preparer();
    act(() => result.current.actions.modifierConfiguration({ separateurDecimal: ',' }));
    expect(result.current.etat.corrections).toEqual({});
    expect(result.current.etat.avis).toMatch(/réinitialisées/);
  });

  it('changer de profil les réinitialise aussi', async () => {
    const { result } = await preparer();
    await act(() => result.current.actions.choisirProfil('predefini-western-union', PROFILS_PREDEFINIS));
    expect(result.current.etat.corrections).toEqual({});
    expect(result.current.etat.forcerLignes).toEqual([]);
    expect(result.current.etat.avis).toMatch(/réinitialisées/);
  });

  it('relancer la vérification sans rien changer conserve les corrections', async () => {
    const { result } = await preparer();
    await act(() => result.current.actions.verifier());
    expect(result.current.etat.corrections).toEqual({ 2: { type: 'RECEPTION', montantCentimes: 15_000 } });
    expect(result.current.etat.avis).toBeNull();
  });
});

describe('assistant d’import — dates ambiguës (revue #18)', () => {
  const AMBIGU = 'Jour;Somme;Sens\n03/04/2026;150,00;Envoi\n05/06/2026;80,00;Retrait\n';

  it('sans profil, des dates lisibles en jour/mois et mois/jour bloquent la vérification jusqu’au choix', async () => {
    const { result } = renderHook(() => useAssistantImport());
    await act(() => result.current.actions.deposerFichier(fichier(AMBIGU), PROFILS_PREDEFINIS));
    act(() => result.current.actions.modifierConfiguration({ operateur: 'RIA' }));
    expect(formatDateAPreciser(result.current.etat)).toMatchObject({ jourMois: 'dd/MM/yyyy', moisJour: 'MM/dd/yyyy', exemple: '03/04/2026' });

    await act(() => result.current.actions.verifier());
    expect(result.current.etat.analyse).toBeNull();
    expect(result.current.etat.erreur).toMatch(/format des dates/);

    act(() => result.current.actions.modifierConfiguration({ formatDate: 'MM/dd/yyyy' }));
    expect(formatDateAPreciser(result.current.etat)).toBeNull();
    await act(() => result.current.actions.verifier());
    expect(result.current.etat.analyse?.lignes[0]?.saisie?.dateHeure).toBe(new Date(2026, 2, 4).toISOString());
  });

  it('un profil choisi ou reconnu fixe le format : rien à préciser', async () => {
    const choisi = renderHook(() => useAssistantImport());
    await act(() => choisi.result.current.actions.choisirProfil('predefini-generique-fr', PROFILS_PREDEFINIS));
    await act(() => choisi.result.current.actions.deposerFichier(fichier('Date;Heure;Opérateur;Type;Montant\n03/04/2026;10:00;WU;Envoi;10,00\n'), PROFILS_PREDEFINIS));
    expect(choisi.result.current.etat.profil?.id).toBe('predefini-generique-fr');
    expect(formatDateAPreciser(choisi.result.current.etat)).toBeNull();

    const entete = 'Date;Heure;Opérateur;Type;Montant;Frais;Commission;Devise;MTCN;Référence;Client;Commentaire';
    const reconnu = renderHook(() => useAssistantImport());
    await act(() => reconnu.result.current.actions.deposerFichier(fichier(`${entete}\n03/04/2026;10:00;WU;Envoi;10,00;;;EUR;;;;\n`), PROFILS_PREDEFINIS));
    expect(reconnu.result.current.etat).toMatchObject({ profilReconnu: true, profil: { id: 'predefini-generique-fr' } });
    expect(formatDateAPreciser(reconnu.result.current.etat)).toBeNull();
  });
});

describe('assistant d’import — double déclenchement (revue K, défaut n° 2)', () => {
  it('deux « Importer » successifs, avant la fin du premier, ne créent qu’un seul lot', async () => {
    const { result } = await preparer();
    await act(async () => {
      const premier = result.current.actions.importer();
      const second = result.current.actions.importer();
      await Promise.all([premier, second]);
    });
    expect(await db.importLots.count()).toBe(1);
    expect(result.current.etat.etape).toBe('resultat');
  });
});
