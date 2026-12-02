// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { SaisieOperation } from '@/domaine/schemas';
import type { RapportImport } from '@/domaine/types';
import { db, viderBase } from './db';
import { ErreurEtatInvalide, ErreurJourneeCloturee } from './erreurs';
import {
  annulerLot,
  apercuValidationLot,
  creerOperationsEnLot,
  listerLots,
  obtenirLot,
  trouverLotsParEmpreinte,
  validerLot,
} from './importLots';
import { cloturerJournee } from './journees';
import { creerOperation, listerOperations, supprimerOperation } from './operations';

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
    expect((await db.outbox.toArray()).filter((o) => o.entite !== 'audit')).toHaveLength(3);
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

describe('doublons probables et validation du lot (revue #1, D-17)', () => {
  const rapportDe = (n: number): RapportImport => ({
    total: n,
    importees: n,
    ignorees: 0,
    erreurs: 0,
    doublons: 0,
    lignes: Array.from({ length: n }, (_, i) => ({ numero: i + 2, statut: 'importee' as const, messages: [] })),
  });
  const lot = (n: number, empreinte = 'c') => ({ ...descriptionLot, empreinteFichier: empreinte.repeat(64), rapport: rapportDe(n) });
  const envoi = (dateHeure: string, montantCentimes: number, ligneImport: number): SaisieOperation => ({ dateHeure, operateur: 'WU', type: 'ENVOI', montantCentimes, ligneImport });

  it('marque à l’import les doublons probables (opération existante ou autre ligne du lot)', async () => {
    const existante = await creerOperation({ dateHeure: '2026-11-29T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 5_000 });
    const { operations } = await creerOperationsEnLot(lot(3), [
      { ...envoi('2026-11-29T10:03:00.000Z', 5_000, 2), doublonPotentiel: { operationId: existante.id } },
      envoi('2026-11-29T11:00:00.000Z', 7_000, 3),
      { ...envoi('2026-11-29T11:04:00.000Z', 7_000, 4), doublonPotentiel: { ligne: 3 } },
    ]);
    expect(operations.map((o) => o.doublonPotentielDe)).toEqual([existante.id, undefined, operations[1]!.id]);
    expect((await db.operations.get(operations[2]!.id))?.doublonPotentielDe).toBe(operations[1]!.id);
  });

  it('valider le lot laisse les opérations marquées en brouillon et dit pourquoi', async () => {
    const existante = await creerOperation({ dateHeure: '2026-11-29T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 5_000 });
    const { lot: l, operations } = await creerOperationsEnLot(lot(2), [
      { ...envoi('2026-11-29T10:03:00.000Z', 5_000, 2), doublonPotentiel: { operationId: existante.id } },
      envoi('2026-11-29T12:00:00.000Z', 9_000, 3),
    ]);

    const apercu = await apercuValidationLot(l.id);
    expect(apercu.aValider.map((o) => o.id)).toEqual([operations[1]!.id]);
    expect(apercu.enAttente.map((e) => [e.operation.id, e.doublons.map((d) => d.id)])).toEqual([[operations[0]!.id, [existante.id]]]);
    expect(apercu.enAttente[0]?.motif.replace(/[\u202F\u00A0]/g, ' ')).toBe('Doublon possible de : 29/11/2026 11:00, envoi de 50,00 € (validée)');

    const resultat = await validerLot(l.id);
    expect(resultat.nombreOperations).toBe(1);
    expect(resultat.lot.statut).toBe('valide');
    expect(resultat.enBrouillon.map((e) => e.operation.id)).toEqual([operations[0]!.id]);
    expect((await db.operations.get(operations[0]!.id))?.statut).toBe('brouillon');
    expect((await db.operations.get(operations[1]!.id))?.statut).toBe('validee');
    const audit = await db.audit.where('action').equals('validation_import').first();
    expect(audit?.resume).toBe('Validation de l’import « wu-novembre.csv » : 1 opération validée, 1 laissée en brouillon (doublon possible)');
  });

  it('valide aussi les doublons listés quand l’utilisateur l’accepte nommément', async () => {
    const existante = await creerOperation({ dateHeure: '2026-11-29T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 5_000 });
    const { lot: l, operations } = await creerOperationsEnLot(lot(1), [{ ...envoi('2026-11-29T10:03:00.000Z', 5_000, 2), doublonPotentiel: { operationId: existante.id } }]);
    const resultat = await validerLot(l.id, { validerAussi: { [operations[0]!.id]: [existante.id] } });
    expect(resultat).toMatchObject({ nombreOperations: 1, enBrouillon: [] });
    expect((await db.operations.get(operations[0]!.id))?.statut).toBe('validee');
  });

  it('une approbation ne couvre pas un AUTRE doublon apparu depuis', async () => {
    const existante = await creerOperation({ dateHeure: '2026-11-29T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 5_000 });
    const { lot: l, operations } = await creerOperationsEnLot(lot(1), [{ ...envoi('2026-11-29T10:03:00.000Z', 5_000, 2), doublonPotentiel: { operationId: existante.id } }]);
    const nouvelle = await creerOperation({ dateHeure: '2026-11-29T10:05:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 5_000 });
    const resultat = await validerLot(l.id, { validerAussi: { [operations[0]!.id]: [existante.id] } });
    expect(resultat.nombreOperations).toBe(0);
    expect(resultat.enBrouillon[0]?.doublons.map((d) => d.id).sort()).toEqual([existante.id, nouvelle.id].sort());
  });

  it('relance la détection au moment de la validation et marque le nouveau doublon', async () => {
    const { lot: l, operations } = await creerOperationsEnLot(lot(1), [envoi('2026-11-29T10:00:00.000Z', 5_000, 2)]);
    // Saisie manuelle de la même opération APRÈS l'import.
    const saisie = await creerOperation({ dateHeure: '2026-11-29T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 5_000 });
    const resultat = await validerLot(l.id);
    expect(resultat.nombreOperations).toBe(0);
    expect(resultat.enBrouillon.map((e) => e.doublons.map((d) => d.id))).toEqual([[saisie.id]]);
    const apres = await db.operations.get(operations[0]!.id);
    expect(apres).toMatchObject({ statut: 'brouillon', doublonPotentielDe: saisie.id });
  });

  it('deux lots du même relevé validés l’un après l’autre : le second ne double pas les balances', async () => {
    const premier = await creerOperationsEnLot(lot(1, 'd'), [envoi('2026-11-29T10:00:00.000Z', 5_000, 2)]);
    const second = await creerOperationsEnLot(lot(1, 'e'), [envoi('2026-11-29T10:00:00.000Z', 5_000, 2)]);
    expect((await validerLot(premier.lot.id)).nombreOperations).toBe(1);
    const r = await validerLot(second.lot.id);
    expect(r.nombreOperations).toBe(0);
    expect(r.enBrouillon[0]?.doublons.map((d) => d.id)).toEqual([premier.operations[0]!.id]);
  });

  it('un même MTCN qu’une opération validée, même des jours plus tôt, reste en brouillon', async () => {
    const ancienne = await creerOperation({ dateHeure: '2026-11-02T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 5_000, mtcn: '123-456' });
    const { lot: l } = await creerOperationsEnLot(lot(1), [{ ...envoi('2026-11-29T10:00:00.000Z', 6_000, 2), mtcn: '123456' }]);
    const r = await validerLot(l.id);
    expect(r.nombreOperations).toBe(0);
    expect(r.enBrouillon[0]?.doublons.map((d) => d.id)).toEqual([ancienne.id]);
  });

  it('deux lignes du même lot marquées l’une contre l’autre : la seconde attend, avec la ligne en cause', async () => {
    const { lot: l, operations } = await creerOperationsEnLot(lot(2), [
      envoi('2026-11-29T11:00:00.000Z', 7_000, 2),
      { ...envoi('2026-11-29T11:04:00.000Z', 7_000, 3), doublonPotentiel: { ligne: 2 } },
    ]);
    const apercu = await apercuValidationLot(l.id);
    expect(apercu.aValider.map((o) => o.id)).toEqual([operations[0]!.id]);
    expect(apercu.enAttente[0]?.motif.replace(/[\u202f\u00a0]/g, ' ')).toBe('Doublon possible de : 29/11/2026 12:00, envoi de 70,00 € (ligne 2 du même import)');
  });

  it('une marque devenue caduque (opération d’origine à la corbeille) ne bloque plus', async () => {
    const existante = await creerOperation({ dateHeure: '2026-11-29T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 5_000 });
    const { lot: l } = await creerOperationsEnLot(lot(1), [{ ...envoi('2026-11-29T10:03:00.000Z', 5_000, 2), doublonPotentiel: { operationId: existante.id } }]);
    await supprimerOperation(existante.id);
    expect((await validerLot(l.id)).nombreOperations).toBe(1);
  });
});
