// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { empreinteSha256 } from './empreinte';

describe('empreinteSha256', () => {
  it('calcule le SHA-256 hexadécimal (64 caractères) d’un contenu', async () => {
    // Vecteur de test FIPS 180-2 : SHA-256("abc").
    expect(await empreinteSha256(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('accepte un ArrayBuffer et renvoie la même empreinte', async () => {
    const octets = new TextEncoder().encode('Date;Montant');
    expect(await empreinteSha256(octets.buffer)).toBe(await empreinteSha256(octets));
  });
});
