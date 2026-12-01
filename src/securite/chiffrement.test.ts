// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ErreurMetier } from '@/donnees/erreurs';
import {
  chiffrer,
  dechiffrer,
  ErreurDechiffrement,
  estEnveloppeChiffree,
  FORMAT_CHIFFRE,
  ITERATIONS_CHIFFREMENT,
  lireEnveloppe,
} from './chiffrement';

const texte = (s: string) => new TextEncoder().encode(s);
const lire = (o: Uint8Array) => new TextDecoder().decode(o);

describe('chiffrer / dechiffrer', () => {
  it('produit une enveloppe JSON versionnée AES-GCM / PBKDF2-SHA-256 310 000 itérations', async () => {
    const e = await chiffrer(texte('{"a":1}'), 'mot de passe solide', 'json');
    expect(e).toMatchObject({
      format: FORMAT_CHIFFRE,
      version: 1,
      kdf: 'PBKDF2-SHA-256',
      algorithme: 'AES-GCM-256',
      iterations: ITERATIONS_CHIFFREMENT,
      contenu: 'json',
    });
    expect(ITERATIONS_CHIFFREMENT).toBeGreaterThanOrEqual(310_000);
    expect(atob(e.sel)).toHaveLength(16);
    expect(atob(e.iv)).toHaveLength(12);
    expect(JSON.parse(JSON.stringify(e))).toEqual(e);
    expect(JSON.stringify(e)).not.toContain('"a":1');
  });

  it('aller-retour avec le bon mot de passe', async () => {
    const original = texte('Données confidentielles — 1 234,56 €');
    const e = await chiffrer(original, 'Bon-Mot-De-Passe-42', 'json');
    expect(lire(await dechiffrer(e, 'Bon-Mot-De-Passe-42'))).toBe('Données confidentielles — 1 234,56 €');
  });

  it('sel et IV aléatoires : deux chiffrements du même contenu diffèrent', async () => {
    const a = await chiffrer(texte('x'), 'motdepasse', 'json');
    const b = await chiffrer(texte('x'), 'motdepasse', 'json');
    expect(a.sel).not.toBe(b.sel);
    expect(a.iv).not.toBe(b.iv);
    expect(a.donnees).not.toBe(b.donnees);
  });

  it('erreur claire avec un mauvais mot de passe', async () => {
    const e = await chiffrer(texte('secret'), 'le-bon', 'zip');
    const promesse = dechiffrer(e, 'le-mauvais');
    await expect(promesse).rejects.toBeInstanceOf(ErreurDechiffrement);
    await expect(dechiffrer(e, 'le-mauvais')).rejects.toThrow(/mot de passe incorrect/i);
  });

  it('détecte une altération des données ou de l’en-tête', async () => {
    const e = await chiffrer(texte('secret'), 'le-bon', 'json');
    const octets = Uint8Array.from(atob(e.donnees), (c) => c.charCodeAt(0));
    octets[0] = (octets[0] ?? 0) ^ 0xff;
    const alteree = { ...e, donnees: btoa(String.fromCharCode(...octets)) };
    await expect(dechiffrer(alteree, 'le-bon')).rejects.toBeInstanceOf(ErreurDechiffrement);
    await expect(dechiffrer({ ...e, contenu: 'zip' }, 'le-bon')).rejects.toBeInstanceOf(ErreurDechiffrement);
  });

  it('refuse un mot de passe vide', async () => {
    await expect(chiffrer(texte('x'), '', 'json')).rejects.toBeInstanceOf(ErreurMetier);
  });
});

describe('lireEnveloppe', () => {
  it('reconnaît une enveloppe valide', async () => {
    const e = await chiffrer(texte('x'), 'motdepasse', 'json');
    expect(estEnveloppeChiffree(JSON.parse(JSON.stringify(e)))).toBe(true);
    expect(lireEnveloppe(JSON.parse(JSON.stringify(e)))).toEqual(e);
  });

  it('refuse un objet qui n’est pas une enveloppe', () => {
    expect(estEnveloppeChiffree({ meta: {} })).toBe(false);
    expect(() => lireEnveloppe({ format: 'autre' })).toThrow(ErreurMetier);
  });

  it('refuse une version de format inconnue avec un message explicite', async () => {
    const e = await chiffrer(texte('x'), 'motdepasse', 'json');
    expect(() => lireEnveloppe({ ...e, version: 2 })).toThrow(/version 2.*non prise en charge/i);
  });

  it('refuse un nombre d’itérations déraisonnable (fichier piégé)', async () => {
    const e = await chiffrer(texte('x'), 'motdepasse', 'json');
    expect(() => lireEnveloppe({ ...e, iterations: 1000 })).toThrow(ErreurMetier);
    expect(() => lireEnveloppe({ ...e, iterations: 2_000_000_000 })).toThrow(ErreurMetier);
  });
});
