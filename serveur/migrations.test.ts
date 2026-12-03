// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import type { Base } from './base';
import { migrer } from './migrations';
import { creerBasePglite } from './test/basePglite';

let base: Base | undefined;
afterEach(async () => {
  await base?.fermer();
  base = undefined;
});

describe('migrations', () => {
  it('migrer est idempotente', async () => {
    base = await creerBasePglite();
    await migrer(base);
    await migrer(base);
    expect(await base.requete('SELECT count(*)::int AS n FROM schema_migrations')).toEqual([{ n: 2 }]);
  });

  it('transaction annulée sur erreur', async () => {
    base = await creerBasePglite();
    await expect(
      base.transaction(async (tx) => {
        await tx.requete("INSERT INTO tentatives (cle) VALUES ('x')");
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
    expect(await base.requete('SELECT * FROM tentatives')).toEqual([]);
  });

  it('transaction validée', async () => {
    base = await creerBasePglite();
    await base.transaction(async (tx) => {
      await tx.requete("INSERT INTO tentatives (cle) VALUES ('y')");
    });
    expect(await base.requete('SELECT cle FROM tentatives')).toEqual([{ cle: 'y' }]);
  });

  it('bytea est renvoyé en Uint8Array', async () => {
    base = await creerBasePglite();
    await base.requete('INSERT INTO morceaux_pieces (piece_id, indice, contenu) VALUES ($1, 0, $2)', ['p', new Uint8Array([1, 2, 3])]);
    const [ligne] = await base.requete<{ contenu: Uint8Array }>('SELECT contenu FROM morceaux_pieces');
    expect(ligne?.contenu).toBeInstanceOf(Uint8Array);
    expect([...(ligne?.contenu ?? [])]).toEqual([1, 2, 3]);
  });
});
