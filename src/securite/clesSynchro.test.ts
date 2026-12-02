// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ErreurDechiffrement } from './chiffrement';
import {
  deballerCleDonnees,
  deriverClesCompte,
  emballerCleDonnees,
  genererCleDonnees,
  genererCodeSecours,
  importerCleDonnees,
  normaliserCodeSecours,
} from './clesSynchro';

const sel = new Uint8Array(16).fill(7);

describe('deriverClesCompte', () => {
  it('même mot de passe et même sel → même clé de connexion ; autre mot de passe ou autre sel → autre clé', async () => {
    const a = await deriverClesCompte('mot de passe long', sel, 1000);
    const b = await deriverClesCompte('mot de passe long', sel, 1000);
    const c = await deriverClesCompte('autre mot de passe', sel, 1000);
    const d = await deriverClesCompte('mot de passe long', new Uint8Array(16).fill(8), 1000);
    expect(a.cleConnexion).toBe(b.cleConnexion);
    expect(a.cleConnexion).not.toBe(c.cleConnexion);
    expect(a.cleConnexion).not.toBe(d.cleConnexion);
    expect(atob(a.cleConnexion)).toHaveLength(32);
  });

  it('la clé d’emballage n’est pas extractible', async () => {
    const { cleEmballage } = await deriverClesCompte('mot de passe long', sel, 1000);
    expect(cleEmballage.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', cleEmballage)).rejects.toThrow();
  });
});

describe('clé de données', () => {
  it('32 octets aléatoires, importable en AES-GCM non extractible', async () => {
    const brute = genererCleDonnees();
    expect(brute).toHaveLength(32);
    expect(genererCleDonnees()).not.toEqual(brute);
    const cle = await importerCleDonnees(brute);
    expect(cle.extractable).toBe(false);
    expect(cle.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
  });

  it('emballée, elle ne se déballe qu’avec le bon mot de passe', async () => {
    const brute = genererCleDonnees();
    const bonne = (await deriverClesCompte('mot de passe long', sel, 1000)).cleEmballage;
    const e = await emballerCleDonnees(brute, bonne);
    expect(await deballerCleDonnees(e, bonne)).toEqual(brute);
    const mauvaise = (await deriverClesCompte('autre mot de passe', sel, 1000)).cleEmballage;
    await expect(deballerCleDonnees(e, mauvaise)).rejects.toThrow(ErreurDechiffrement);
    await expect(deballerCleDonnees(e, mauvaise)).rejects.toThrow('Mot de passe incorrect.');
  });

  it('une valeur emballée altérée ou illisible est refusée', async () => {
    const bonne = (await deriverClesCompte('mot de passe long', sel, 1000)).cleEmballage;
    await expect(deballerCleDonnees('pas du base64 !!', bonne)).rejects.toThrow(ErreurDechiffrement);
    await expect(deballerCleDonnees('AAAA', bonne)).rejects.toThrow(ErreurDechiffrement);
  });
});

describe('code de secours', () => {
  it('format et normalisation tolérante', () => {
    expect(genererCodeSecours()).toMatch(/^([0-9A-HJKMNP-TV-Z]{5}-){4}[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(genererCodeSecours()).not.toBe(genererCodeSecours());
    expect(normaliserCodeSecours(' abcde-o1il ')).toBe('ABCDE0111');
  });

  it('un code généré est stable par normalisation', () => {
    const code = genererCodeSecours();
    expect(normaliserCodeSecours(code)).toBe(code.replaceAll('-', ''));
    expect(normaliserCodeSecours(code.toLowerCase())).toBe(code.replaceAll('-', ''));
  });
});
