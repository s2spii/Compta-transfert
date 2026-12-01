// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, viderBase } from '@/donnees/db';
import { creerDepot } from '@/donnees/depots';
import { ErreurMetier } from '@/donnees/erreurs';
import { creerOperation, supprimerOperation } from '@/donnees/operations';
import { activerPin } from '@/securite/verrouillage';
import {
  creerInstantane,
  instantaneSiNecessaire,
  listerInstantanes,
  motifInstantane,
  NOMBRE_INSTANTANES_CONSERVES,
} from './instantanes';
import { lireInstantane, restaurerInstantane } from './restauration';

const H = 60 * 60 * 1000;
const t0 = new Date('2026-12-01T07:00:00.000Z');
const plus = (ms: number) => new Date(t0.getTime() + ms);

async function uneOperation(montantCentimes = 10_000) {
  return creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes });
}

beforeEach(async () => {
  await viderBase();
});

describe('instantanés quotidiens', () => {
  it('n’en crée pas sur une base sans opération ni dépôt', async () => {
    expect(await instantaneSiNecessaire(t0)).toBeNull();
    expect(await db.instantanes.count()).toBe(0);
  });

  it('en crée un au démarrage, puis pas d’autre avant 24 h', async () => {
    await uneOperation();
    const premier = await instantaneSiNecessaire(t0);
    expect(premier).toMatchObject({ creeLe: t0.toISOString(), jour: '2026-12-01', formatVersion: 1 });
    expect(motifInstantane(premier!.id)).toBe('quotidien');
    expect(await instantaneSiNecessaire(plus(23 * H))).toBeNull();
    expect(await instantaneSiNecessaire(plus(24 * H))).not.toBeNull();
    expect(await db.instantanes.count()).toBe(2);
  });

  it('conserve uniquement les 7 plus récents', async () => {
    await uneOperation();
    expect(NOMBRE_INSTANTANES_CONSERVES).toBe(7);
    for (let j = 0; j < 10; j += 1) await instantaneSiNecessaire(plus(j * 24 * H));
    const liste = await listerInstantanes();
    expect(liste).toHaveLength(7);
    expect(liste[0]!.creeLe).toBe(plus(9 * 24 * H).toISOString());
    expect(liste.at(-1)!.creeLe).toBe(plus(3 * 24 * H).toISOString());
  });

  it('liste du plus récent au plus ancien avec le motif', async () => {
    await uneOperation();
    await creerInstantane('quotidien', { maintenant: t0 });
    await creerInstantane('manuel', { maintenant: plus(H) });
    expect(await listerInstantanes()).toEqual([
      expect.objectContaining({ creeLe: plus(H).toISOString(), motif: 'manuel' }),
      expect.objectContaining({ creeLe: t0.toISOString(), motif: 'quotidien' }),
    ]);
  });

  it('n’inclut ni les pièces jointes, ni les instantanés, ni le PIN', async () => {
    await uneOperation();
    await activerPin('86420');
    const pin = (await db.parametres.get('parametres'))!.verrouillage.pin!;
    await creerDepot(
      { dateHeure: '2026-11-30T16:00:00.000Z', montantCentimes: 5_000, repartition: [{ operateur: 'WU', montantCentimes: 5_000 }] },
      { pieceJointe: new Blob([new Uint8Array(2048).fill(7)], { type: 'image/png' }) },
    );
    await creerInstantane('manuel', { maintenant: t0 });
    const second = await creerInstantane('manuel', { maintenant: plus(H) });
    const document = JSON.parse(second!.contenu) as { meta: { piecesJointes: string }; tables: Record<string, unknown[]> };
    expect(document.meta.piecesJointes).toBe('exclues');
    expect(document.tables.piecesJointes).toEqual([]);
    expect(document.tables).not.toHaveProperty('instantanes');
    expect(second!.contenu).not.toContain(pin.hachage);
    expect(second!.tailleOctets).toBe(new Blob([second!.contenu]).size);
  });
});

describe('restauration d’un instantané', () => {
  it('rétablit les données et conserve les pièces jointes actuelles', async () => {
    const op = await uneOperation(10_000);
    await creerDepot(
      { dateHeure: '2026-11-30T16:00:00.000Z', montantCentimes: 5_000, repartition: [{ operateur: 'WU', montantCentimes: 5_000 }] },
      { pieceJointe: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }) },
    );
    const instantane = await creerInstantane('manuel', { maintenant: t0 });

    // Fausse manipulation après l'instantané.
    await supprimerOperation(op.id);
    await uneOperation(99_900);

    await restaurerInstantane(instantane!.id);
    const operations = await db.operations.toArray();
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({ id: op.id, montantCentimes: 10_000, supprimeLe: null });
    expect(await db.piecesJointes.count()).toBe(1);
    // Un instantané « avant restauration » permet d'annuler la restauration.
    const motifs = (await listerInstantanes()).map((i) => i.motif);
    expect(motifs).toContain('avant-restauration');
    expect((await db.audit.toArray()).at(-1)).toMatchObject({ action: 'restauration_sauvegarde', resume: expect.stringMatching(/instantané/) as string });
  });

  it('refuse un instantané disparu ou corrompu', async () => {
    await expect(lireInstantane('inexistant')).rejects.toBeInstanceOf(ErreurMetier);
    await db.instantanes.add({ id: 'manuel-x', creeLe: t0.toISOString(), jour: '2026-12-01', formatVersion: 1, tailleOctets: 3, contenu: '{x' });
    await expect(lireInstantane('manuel-x')).rejects.toThrow(/illisible/);
  });

  it('ne verrouille pas les tables métier en écriture pendant la lecture (saisie jamais bloquée)', async () => {
    await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 1_000 });
    const espion = vi.spyOn(db, 'transaction');
    try {
      expect(await creerInstantane('manuel', { maintenant: t0 })).not.toBeNull();
      const ecritures = espion.mock.calls.filter((appel) => appel[0] === 'rw');
      expect(ecritures.length).toBeGreaterThan(0);
      for (const appel of ecritures) {
        const tables = (appel.slice(1, -1).flat() as { name: string }[]).map((t) => t.name);
        expect(tables).toEqual(['instantanes']);
      }
    } finally {
      espion.mockRestore();
    }
  });
});
