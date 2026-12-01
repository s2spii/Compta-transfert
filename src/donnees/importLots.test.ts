// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { SaisieOperation } from '@/domaine/schemas';
import type { RapportImport } from '@/domaine/types';
import { db, viderBase } from './db';
import { ErreurEtatInvalide, ErreurJourneeCloturee } from './erreurs';
import {
  annulerLot,
  creerOperationsEnLot,
  listerLots,
  obtenirLot,
  trouverLotsParEmpreinte,
  validerLot,
} from './importLots';
import { cloturerJournee } from './journees';
import { listerOperations, supprimerOperation } from './operations';

const rapport: RapportImport = {
  total: 3,
  importees: 2,
  ignorees: 0,
  erreurs: 1,
  doublons: 0,
  lignes: [
    { numero: 2, statut: 'importee', messages: [] },
    { numero: 3, statut: 'importee', messages: [] },
    { numero: 4, statut: 'erreur', messages: ['Montant invalide'] },
  ],
};

const lignes: SaisieOperation[] = [
  { dateHeure: '2026-11-29T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 1_000, ligneImport: 2, statut: 'validee' },
  { dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'RECEPTION', montantCentimes: 2_000, ligneImport: 3 },
];

const descriptionLot = {
  nomFichier: 'wu-novembre.csv',
  tailleOctets: 1234,
  empreinteFichier: 'b'.repeat(64),
  profilId: null,
  rapport,
};

beforeEach(async () => {
  await viderBase();
});

describe('lots d’import', () => {
  it('crée le lot et ses opérations en brouillon dans une seule transaction', async () => {
    const { lot, operations } = await creerOperationsEnLot(descriptionLot, lignes);
    expect(lot).toMatchObject({ statut: 'brouillon', nomFichier: 'wu-novembre.csv', poste: 'Caisse 1', version: 1 });
    expect(operations).toHaveLength(2);
    expect(operations.every((o) => o.statut === 'brouillon' && o.importId === lot.id)).toBe(true);
    expect(operations.map((o) => o.ligneImport)).toEqual([2, 3]);
    expect(await obtenirLot(lot.id)).toEqual(lot);
    expect(await db.audit.where('action').equals('import').count()).toBe(1);
    expect(await db.outbox.count()).toBe(3);
    expect(await trouverLotsParEmpreinte('b'.repeat(64))).toHaveLength(1);
    expect(await listerLots()).toHaveLength(1);
  });

  it('refuse un lot touchant une journée clôturée (rien n’est écrit)', async () => {
    await cloturerJournee('2026-11-30');
    await expect(creerOperationsEnLot(descriptionLot, lignes)).rejects.toBeInstanceOf(ErreurJourneeCloturee);
    expect(await db.importLots.count()).toBe(0);
    expect(await db.operations.count()).toBe(0);
  });

  it('valide le lot : brouillons → validées (sauf supprimées)', async () => {
    const { lot, operations } = await creerOperationsEnLot(descriptionLot, lignes);
    await supprimerOperation(operations[1]!.id);
    const resultat = await validerLot(lot.id);
    expect(resultat.lot.statut).toBe('valide');
    expect(resultat.nombreOperations).toBe(1);
    const page = await listerOperations({ importId: lot.id, supprimees: 'inclure' });
    expect(page.elements.map((o) => o.statut).sort()).toEqual(['brouillon', 'validee']);
    expect(await db.audit.where('action').equals('validation_import').count()).toBe(1);
    await expect(validerLot(lot.id)).rejects.toBeInstanceOf(ErreurEtatInvalide);
  });

  it('annule le lot : toutes ses opérations partent à la corbeille', async () => {
    const { lot } = await creerOperationsEnLot(descriptionLot, lignes);
    await validerLot(lot.id);
    const resultat = await annulerLot(lot.id, 'Mauvais fichier');
    expect(resultat.lot.statut).toBe('annule');
    expect(resultat.nombreOperations).toBe(2);
    expect((await listerOperations({ importId: lot.id })).total).toBe(0);
    expect((await listerOperations({ importId: lot.id, supprimees: 'seulement' })).total).toBe(2);
    const audit = await db.audit.where('action').equals('annulation_import').first();
    expect(audit?.resume).toMatch(/Mauvais fichier/);
    await expect(annulerLot(lot.id)).rejects.toBeInstanceOf(ErreurEtatInvalide);
  });

  it('refuse d’annuler un lot dont une journée a été clôturée entre-temps', async () => {
    const { lot } = await creerOperationsEnLot(descriptionLot, lignes);
    await validerLot(lot.id);
    await cloturerJournee('2026-11-29');
    await expect(annulerLot(lot.id)).rejects.toBeInstanceOf(ErreurJourneeCloturee);
  });
});
