// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { depotsPourCalcul, journeesPourCalcul, operationsPourCalcul } from './cacheCalcul';
import { db, viderBase } from './db';
import { creerDepot } from './depots';
import { cloturerJournee } from './journees';
import { creerOperation, modifierOperation, supprimerOperation } from './operations';

const saisie = (montantCentimes: number) => ({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU' as const, type: 'ENVOI' as const, montantCentimes });

beforeEach(async () => {
  await viderBase();
});

describe('cache des données de calcul', () => {
  it('ne relit pas la base tant qu’aucune écriture ne la modifie (une lecture partagée)', async () => {
    await creerOperation(saisie(1_000));
    // Espion sur le prototype commun des tables Dexie, appels filtrés sur la table `operations`.
    const prototype = Object.getPrototypeOf(db.operations) as { toArray: () => Promise<unknown[]> };
    const lecture = vi.spyOn(prototype, 'toArray');
    const lecturesOperations = () => lecture.mock.contexts.filter((table) => (table as { name: string }).name === 'operations').length;
    try {
      const [a, b] = await Promise.all([operationsPourCalcul(), operationsPourCalcul()]);
      const c = await operationsPourCalcul();
      expect(a).toBe(b);
      expect(c).toBe(a);
      expect(a.map((o) => o.montantCentimes)).toEqual([1_000]);
      expect(lecturesOperations()).toBe(1);
    } finally {
      lecture.mockRestore();
    }
  });

  it('suit chaque écriture : création, modification, suppression, vidage', async () => {
    const op = await creerOperation(saisie(1_000));
    expect((await operationsPourCalcul()).map((o) => o.montantCentimes)).toEqual([1_000]);
    await creerOperation(saisie(2_000));
    expect((await operationsPourCalcul()).map((o) => o.montantCentimes).sort()).toEqual([1_000, 2_000]);
    await modifierOperation(op.id, { montantCentimes: 1_500 });
    expect((await operationsPourCalcul()).find((o) => o.id === op.id)?.montantCentimes).toBe(1_500);
    await supprimerOperation(op.id);
    expect((await operationsPourCalcul()).find((o) => o.id === op.id)?.supprimeLe).not.toBeNull();
    await viderBase();
    expect(await operationsPourCalcul()).toEqual([]);
  });

  it('distingue les tables : une écriture de dépôt n’invalide pas les opérations', async () => {
    await creerOperation(saisie(1_000));
    const avant = await operationsPourCalcul();
    await creerDepot({ dateHeure: '2026-11-30T16:00:00.000Z', montantCentimes: 500, repartition: [{ operateur: 'WU', montantCentimes: 500 }] });
    expect(await operationsPourCalcul()).toBe(avant);
    expect((await depotsPourCalcul()).map((d) => d.montantCentimes)).toEqual([500]);
    await cloturerJournee('2026-11-30');
    expect((await journeesPourCalcul()).map((j) => j.statut)).toEqual(['cloturee']);
  });
});
