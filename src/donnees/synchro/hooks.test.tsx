import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db, viderBase } from '../db';
import { modifierEtatSynchro } from './etat';
import { useSynchro } from './hooks';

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
