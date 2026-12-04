import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db, viderBase } from '../db';
import { modifierEtatSynchro } from './etat';
import { PLAFOND_EN_ATTENTE, useSynchro } from './hooks';

beforeEach(async () => {
  await viderBase();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});
afterEach(() => {
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});

describe('useSynchro', () => {
  it('desactivee par défaut', async () => {
    const { result } = renderHook(() => useSynchro());
    await waitFor(() => expect(result.current.statut).toBe('desactivee'));
  });

  it('a_jour, puis en_attente (n) avec des écritures en outbox', async () => {
    await modifierEtatSynchro({ actif: true, derniereSynchroLe: '2026-12-01T10:00:00.000Z' });
    const { result } = renderHook(() => useSynchro());
    await waitFor(() => expect(result.current.statut).toBe('a_jour'));
    expect(result.current.derniereSynchroLe).toBe('2026-12-01T10:00:00.000Z');
    await db.outbox.add({ entite: 'operation', entiteId: 'o1', action: 'upsert', horodatage: '2026-12-01T10:00:00.000Z', version: 1 });
    await db.outbox.add({ entite: 'operation', entiteId: 'o2', action: 'upsert', horodatage: '2026-12-01T10:00:00.000Z', version: 1 });
    await waitFor(() => expect(result.current).toMatchObject({ statut: 'en_attente', enAttente: 2 }));
  });

  it('en attente : enregistrements distincts hors journal d’audit, pas les lignes brutes de l’outbox', async () => {
    await modifierEtatSynchro({ actif: true, derniereSynchroLe: '2026-12-01T10:00:00.000Z' });
    const h = '2026-12-01T10:00:00.000Z';
    await db.outbox.bulkAdd([
      { entite: 'operation', entiteId: 'o1', action: 'upsert', horodatage: h, version: 1 },
      { entite: 'operation', entiteId: 'o1', action: 'upsert', horodatage: h, version: 2 },
      { entite: 'operation', entiteId: 'o1', action: 'delete', horodatage: h, version: 3 },
      { entite: 'depot', entiteId: 'o1', action: 'upsert', horodatage: h, version: 1 },
      { entite: 'audit', entiteId: 'a1', action: 'upsert', horodatage: h, version: 1 },
      { entite: 'audit', entiteId: 'a2', action: 'upsert', horodatage: h, version: 1 },
      { entite: 'parametres', entiteId: 'parametres', action: 'upsert', horodatage: h, version: 1 },
    ]);
    const { result } = renderHook(() => useSynchro());
    await waitFor(() => expect(result.current).toMatchObject({ statut: 'en_attente', enAttente: 3 }));
  });

  it('en attente : seul le journal d’audit attend → à jour', async () => {
    await modifierEtatSynchro({ actif: true });
    await db.outbox.add({ entite: 'audit', entiteId: 'a1', action: 'upsert', horodatage: '2026-12-01T10:00:00.000Z', version: 1 });
    const { result } = renderHook(() => useSynchro());
    await waitFor(() => expect(result.current).toMatchObject({ statut: 'a_jour', enAttente: 0 }));
  });

  it('en attente : décompte plafonné pour une très grande outbox (requête vivante)', async () => {
    await modifierEtatSynchro({ actif: true });
    const h = '2026-12-01T10:00:00.000Z';
    await db.outbox.bulkAdd(
      Array.from({ length: PLAFOND_EN_ATTENTE + 50 }, (_, i) => ({ entite: 'operation' as const, entiteId: `o${i}`, action: 'upsert' as const, horodatage: h, version: 1 })),
    );
    const { result } = renderHook(() => useSynchro());
    await waitFor(() => expect(result.current.enAttente).toBe(PLAFOND_EN_ATTENTE + 1));
  });

  it('reconnexion après non_connecte, raccordement et erreur', async () => {
    await modifierEtatSynchro({ actif: true, derniereErreur: 'non_connecte' });
    const { result } = renderHook(() => useSynchro());
    await waitFor(() => expect(result.current.statut).toBe('reconnexion'));
    await modifierEtatSynchro({ derniereErreur: 'donnee_distante_invalide' });
    await waitFor(() => expect(result.current).toMatchObject({ statut: 'erreur', erreur: 'donnee_distante_invalide' }));
    await modifierEtatSynchro({ derniereErreur: null, raccordement: 'premier' });
    await waitFor(() => expect(result.current.statut).toBe('raccordement'));
  });

  it('hors_ligne quand le navigateur est hors ligne', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await modifierEtatSynchro({ actif: true });
    const { result } = renderHook(() => useSynchro());
    await waitFor(() => expect(result.current.statut).toBe('hors_ligne'));
  });
});
