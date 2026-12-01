import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useJourCourant } from './hooks';

afterEach(() => {
  vi.useRealTimers();
});

describe('useJourCourant', () => {
  it('passe au jour suivant après minuit sans rechargement', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    // 23:59:30 à Paris (fuseau des tests).
    vi.setSystemTime(new Date('2026-12-01T22:59:30.000Z'));
    const { result } = renderHook(() => useJourCourant());
    expect(result.current).toBe('2026-12-01');

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current).toBe('2026-12-02');
  });

  it('se met à jour au retour sur l’onglet (appareil sorti de veille)', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'));
    const { result } = renderHook(() => useJourCourant());
    expect(result.current).toBe('2026-12-01');

    vi.setSystemTime(new Date('2026-12-03T08:00:00.000Z'));
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current).toBe('2026-12-03');
  });
});
