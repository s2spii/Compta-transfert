// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  dureeTemporisationMs,
  egaliteTempsConstant,
  ESSAIS_AVANT_TEMPORISATION,
  etatTemporisation,
  hacherPin,
  ITERATIONS_PIN,
  messageFormatPin,
  verifierPin,
} from './pin';

describe('messageFormatPin', () => {
  it('accepte de 4 à 8 chiffres', () => {
    expect(messageFormatPin('1234')).toBeNull();
    expect(messageFormatPin('12345678')).toBeNull();
  });

  it('refuse un code trop court, trop long ou non numérique', () => {
    expect(messageFormatPin('123')).toMatch(/4 à 8 chiffres/);
    expect(messageFormatPin('123456789')).toMatch(/4 à 8 chiffres/);
    expect(messageFormatPin('12a4')).toMatch(/chiffres/);
    expect(messageFormatPin(' 1234')).toMatch(/chiffres/);
    expect(messageFormatPin('')).toMatch(/4 à 8 chiffres/);
  });

  it('refuse les chiffres arabes-indiens ou autres numéraux Unicode', () => {
    expect(messageFormatPin('١٢٣٤')).not.toBeNull();
  });
});

describe('hacherPin', () => {
  it('utilise PBKDF2 avec au moins 310 000 itérations par défaut', async () => {
    expect(ITERATIONS_PIN).toBeGreaterThanOrEqual(310_000);
    const pin = await hacherPin('2468');
    expect(pin.iterations).toBe(ITERATIONS_PIN);
  });

  it('ne contient jamais le PIN en clair et utilise un sel aléatoire de 16 octets', async () => {
    const a = await hacherPin('13579');
    const b = await hacherPin('13579');
    expect(JSON.stringify(a)).not.toContain('13579');
    expect(atob(a.sel)).toHaveLength(16);
    expect(atob(a.hachage)).toHaveLength(32);
    expect(a.sel).not.toBe(b.sel);
    expect(a.hachage).not.toBe(b.hachage);
  });

  it('refuse de hacher un PIN au format invalide', async () => {
    await expect(hacherPin('12')).rejects.toThrow(/4 à 8 chiffres/);
  });
});

describe('verifierPin', () => {
  it('reconnaît le bon PIN et rejette les autres', async () => {
    const stocke = await hacherPin('0042', { iterations: 1000 });
    expect(await verifierPin('0042', stocke)).toBe(true);
    expect(await verifierPin('0043', stocke)).toBe(false);
    expect(await verifierPin('042', stocke)).toBe(false);
    expect(await verifierPin('', stocke)).toBe(false);
  });

  it('utilise le nombre d’itérations enregistré avec le hachage', async () => {
    const stocke = await hacherPin('9999', { iterations: 2000 });
    expect(await verifierPin('9999', { ...stocke, iterations: 2001 })).toBe(false);
    expect(await verifierPin('9999', stocke)).toBe(true);
  });

  it('renvoie faux (sans lever) si le hachage stocké est corrompu', async () => {
    expect(await verifierPin('1234', { hachage: '@@@', sel: 'xx', iterations: 1000 })).toBe(false);
  });
});

describe('egaliteTempsConstant', () => {
  it('compare tous les octets', () => {
    expect(egaliteTempsConstant(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(egaliteTempsConstant(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(egaliteTempsConstant(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2]))).toBe(false);
  });
});

describe('temporisation progressive', () => {
  it('aucune attente avant 5 échecs', () => {
    expect(ESSAIS_AVANT_TEMPORISATION).toBe(5);
    for (let n = 0; n < 5; n += 1) expect(dureeTemporisationMs(n)).toBe(0);
  });

  it('30 s au 5e échec puis doublement, plafonné à 15 minutes', () => {
    expect(dureeTemporisationMs(5)).toBe(30_000);
    expect(dureeTemporisationMs(6)).toBe(60_000);
    expect(dureeTemporisationMs(7)).toBe(120_000);
    expect(dureeTemporisationMs(10)).toBe(15 * 60_000);
    expect(dureeTemporisationMs(50)).toBe(15 * 60_000);
  });

  it('indique le temps restant d’une temporisation en cours', () => {
    const maintenant = new Date('2026-12-01T10:00:00.000Z');
    expect(etatTemporisation({ bloqueJusquA: null }, maintenant)).toEqual({ bloque: false, restantMs: 0 });
    expect(etatTemporisation({ bloqueJusquA: '2026-12-01T10:00:20.000Z' }, maintenant)).toEqual({ bloque: true, restantMs: 20_000 });
    expect(etatTemporisation({ bloqueJusquA: '2026-12-01T09:59:00.000Z' }, maintenant)).toEqual({ bloque: false, restantMs: 0 });
  });
});
