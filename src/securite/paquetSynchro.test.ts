// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ErreurDechiffrement } from './chiffrement';
import { genererCleDonnees, importerCleDonnees } from './clesSynchro';
import { chiffrerEnregistrement, chiffrerOctets, dechiffrerEnregistrement, dechiffrerOctets } from './paquetSynchro';
import { depuisBase64, versBase64 } from './base64';

const cle = await importerCleDonnees(genererCleDonnees());

describe('enregistrements', () => {
  it('aller-retour ; un paquet déplacé vers un autre id ou une autre table est refusé', async () => {
    const c = await chiffrerEnregistrement(cle, 'operations', 'a', { montant: 1234 });
    expect(await dechiffrerEnregistrement(cle, 'operations', 'a', c)).toEqual({ montant: 1234 });
    await expect(dechiffrerEnregistrement(cle, 'operations', 'b', c)).rejects.toThrow(ErreurDechiffrement);
    await expect(dechiffrerEnregistrement(cle, 'depots', 'a', c)).rejects.toThrow(ErreurDechiffrement);
  });

  it('format : version 0x01 puis IV de 12 octets ; deux chiffrements du même contenu diffèrent', async () => {
    const c = await chiffrerEnregistrement(cle, 'audit', 'x', { a: 1 });
    expect(depuisBase64(c)[0]).toBe(1);
    expect(c).not.toBe(await chiffrerEnregistrement(cle, 'audit', 'x', { a: 1 }));
  });

  it('la compression réduit un enregistrement répétitif', async () => {
    const c = await chiffrerEnregistrement(cle, 'audit', 'x', { t: 'a'.repeat(10_000) });
    expect(c.length).toBeLessThan(2_000);
    expect(await dechiffrerEnregistrement(cle, 'audit', 'x', c)).toEqual({ t: 'a'.repeat(10_000) });
  });

  it('refuse une autre clé, une version inconnue, un contenu tronqué ou invalide', async () => {
    const c = await chiffrerEnregistrement(cle, 'audit', 'x', { a: 1 });
    const autre = await importerCleDonnees(genererCleDonnees());
    await expect(dechiffrerEnregistrement(autre, 'audit', 'x', c)).rejects.toThrow(ErreurDechiffrement);
    const octets = depuisBase64(c);
    octets[0] = 2;
    await expect(dechiffrerEnregistrement(cle, 'audit', 'x', versBase64(octets))).rejects.toThrow(ErreurDechiffrement);
    await expect(dechiffrerEnregistrement(cle, 'audit', 'x', versBase64(octets.subarray(0, 5)))).rejects.toThrow(ErreurDechiffrement);
    await expect(dechiffrerEnregistrement(cle, 'audit', 'x', '%%%')).rejects.toThrow(ErreurDechiffrement);
  });
});

describe('octets', () => {
  it('aller-retour ; mauvais aad, paquet altéré ou trop court refusés', async () => {
    const clair = new Uint8Array([1, 2, 3, 4]);
    const p = await chiffrerOctets(cle, 'piece/1/0', clair);
    expect(p).toHaveLength(12 + 4 + 16);
    expect(await dechiffrerOctets(cle, 'piece/1/0', p)).toEqual(clair);
    await expect(dechiffrerOctets(cle, 'piece/1/1', p)).rejects.toThrow(ErreurDechiffrement);
    const altere = p.slice();
    altere[20] = (altere[20] ?? 0) ^ 1;
    await expect(dechiffrerOctets(cle, 'piece/1/0', altere)).rejects.toThrow(ErreurDechiffrement);
    await expect(dechiffrerOctets(cle, 'piece/1/0', new Uint8Array(5))).rejects.toThrow(ErreurDechiffrement);
  });
});
