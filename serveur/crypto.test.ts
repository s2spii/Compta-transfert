// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { egalTempsConstant, hacherJeton, hacherSecret, jetonAleatoire, verifierSecret } from './crypto';

describe('crypto serveur', () => {
  it('hacherSecret / verifierSecret', async () => {
    const h = await hacherSecret('s');
    expect(h).toMatch(/^pbkdf2-sha256\$100000\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(await verifierSecret('s', h)).toBe(true);
    expect(await verifierSecret('t', h)).toBe(false);
  });

  it('deux hachages du même secret diffèrent (sel aléatoire)', async () => {
    expect(await hacherSecret('s')).not.toBe(await hacherSecret('s'));
  });

  it('verifierSecret refuse un format invalide', async () => {
    expect(await verifierSecret('s', 'n-importe-quoi')).toBe(false);
  });

  it('jetonAleatoire : 32 octets base64url, distincts', () => {
    const a = jetonAleatoire();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(jetonAleatoire()).not.toBe(a);
  });

  it('hacherJeton : SHA-256 hexadécimal', async () => {
    expect(await hacherJeton('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('egalTempsConstant', () => {
    expect(egalTempsConstant('a', 'a')).toBe(true);
    expect(egalTempsConstant('a', 'b')).toBe(false);
    expect(egalTempsConstant('a', 'ab')).toBe(false);
  });
});
