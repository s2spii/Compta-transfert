import { afterEach, describe, expect, it, vi } from 'vitest';
import { apresInactivite } from './demarrage';

afterEach(() => {
  vi.useRealTimers();
});

describe('apresInactivite (instantané quotidien)', () => {
  it('attend le délai sans interaction ; chaque frappe ou clic relance l’attente', () => {
    vi.useFakeTimers();
    const tache = vi.fn();
    apresInactivite(tache, 60_000);
    vi.advanceTimersByTime(50_000);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }));
    vi.advanceTimersByTime(50_000);
    expect(tache).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(59_999);
    expect(tache).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(tache).toHaveBeenCalledTimes(1);
    // Une seule fois, même après d'autres interactions.
    window.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(120_000);
    expect(tache).toHaveBeenCalledTimes(1);
  });

  it('se lance dès que l’onglet passe en arrière-plan, et peut être annulé', () => {
    vi.useFakeTimers();
    const tache = vi.fn();
    apresInactivite(tache, 60_000);
    const visibilite = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(tache).toHaveBeenCalledTimes(1);
    visibilite.mockRestore();

    const autre = vi.fn();
    const annuler = apresInactivite(autre, 60_000);
    annuler();
    vi.advanceTimersByTime(120_000);
    expect(autre).not.toHaveBeenCalled();
  });
});
