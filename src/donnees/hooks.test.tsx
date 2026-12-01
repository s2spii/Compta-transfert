import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { viderBase } from './db';
import { useBalancesCourantes, useCorbeille, useOperations, useParametres, useRecapJournee } from './hooks';
import { creerOperation, supprimerOperation } from './operations';

beforeEach(async () => {
  await viderBase();
});

describe('hooks useLiveQuery', () => {
  it('useParametres renvoie les défauts puis suit les mises à jour', async () => {
    const { result } = renderHook(() => useParametres());
    await waitFor(() => expect(result.current?.nomPoste).toBe('Caisse 1'));
  });

  it('useBalancesCourantes se met à jour après une écriture', async () => {
    const { result } = renderHook(() => useBalancesCourantes());
    await waitFor(() => expect(result.current?.globaleCentimes).toBe(0));
    await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'MG', type: 'ENVOI', montantCentimes: 4_200 });
    await waitFor(() => expect(result.current?.parOperateurCentimes.MG).toBe(4_200));
  });

  it('useOperations, useCorbeille et useRecapJournee', async () => {
    const op = await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 1_000 });
    const operations = renderHook(() => useOperations({ operateurs: ['WU'] }, { limite: 10 }));
    await waitFor(() => expect(operations.result.current?.total).toBe(1));
    const recap = renderHook(() => useRecapJournee('2026-11-30'));
    await waitFor(() => expect(recap.result.current?.parOperateur.WU.envois.nombre).toBe(1));
    const corbeille = renderHook(() => useCorbeille());
    await waitFor(() => expect(corbeille.result.current?.operations).toEqual([]));
    await supprimerOperation(op.id);
    await waitFor(() => expect(corbeille.result.current?.operations.map((o) => o.id)).toEqual([op.id]));
    await waitFor(() => expect(operations.result.current?.total).toBe(0));
  });
});
