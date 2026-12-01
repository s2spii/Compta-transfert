import { describe, expect, it } from 'vitest';
import {
  erreurPieceJointe,
  erreurRepartition,
  expliquerEcart,
  formaterTaille,
  lignesRepartition,
  partsDepuisRepartition,
  partsVides,
  periodeRaccourci,
  resteARepartir,
} from './outils';

const espaces = (s: string | undefined) => (s ?? '').replace(/[\u00a0\u202f]/g, ' ');

describe('répartition entre opérateurs', () => {
  it('calcule le reste à répartir', () => {
    expect(resteARepartir(10_000, { ...partsVides(), WU: 6_000 })).toBe(4_000);
    expect(resteARepartir(10_000, { WU: 6_000, RIA: 4_000, MG: null })).toBe(0);
    expect(resteARepartir(10_000, { WU: 8_000, RIA: 4_000, MG: null })).toBe(-2_000);
    expect(resteARepartir(null, partsVides())).toBe(0);
  });

  it('bloque tant que la somme est différente du montant', () => {
    expect(espaces(erreurRepartition(10_000, { ...partsVides(), WU: 6_000 }))).toBe('Il reste 40,00 € à répartir.');
    expect(espaces(erreurRepartition(10_000, { WU: 8_000, RIA: 4_000, MG: null }))).toBe('La répartition dépasse le montant du dépôt de 20,00 €.');
    expect(erreurRepartition(10_000, partsVides())).toMatch(/Indiquez le montant/);
    expect(erreurRepartition(10_000, { WU: 6_000, RIA: 4_000, MG: null })).toBeUndefined();
  });

  it('ne garde que les parts non nulles', () => {
    expect(lignesRepartition({ WU: 6_000, RIA: 0, MG: 4_000 })).toEqual([
      { operateur: 'WU', montantCentimes: 6_000 },
      { operateur: 'MG', montantCentimes: 4_000 },
    ]);
    expect(partsDepuisRepartition([{ operateur: 'RIA', montantCentimes: 500 }])).toEqual({ WU: null, RIA: 500, MG: null });
  });
});

describe('justificatif', () => {
  it('refuse un fichier trop lourd ou d’un autre type', () => {
    expect(erreurPieceJointe({ type: 'image/jpeg', size: 2_000_000 })).toBeUndefined();
    expect(erreurPieceJointe({ type: 'application/pdf', size: 10 * 1024 * 1024 })).toBeUndefined();
    expect(erreurPieceJointe({ type: 'image/png', size: 10 * 1024 * 1024 + 1 })).toMatch(/trop lourd/);
    expect(erreurPieceJointe({ type: 'text/plain', size: 10 })).toMatch(/pas accepté/);
  });

  it('formate les tailles', () => {
    expect(formaterTaille(500)).toBe('500 o');
    expect(formaterTaille(2048)).toBe('2 Ko');
    expect(formaterTaille(5 * 1024 * 1024)).toBe('5,0 Mo');
  });
});

describe('comparaison : période et explication', () => {
  it('propose jour, semaine (lundi → dimanche) et mois', () => {
    expect(periodeRaccourci('jour', '2026-12-02')).toEqual({ debut: '2026-12-02', fin: '2026-12-02' });
    expect(periodeRaccourci('semaine', '2026-12-02')).toEqual({ debut: '2026-11-30', fin: '2026-12-06' });
    expect(periodeRaccourci('mois', '2026-12-02')).toEqual({ debut: '2026-12-01', fin: '2026-12-31' });
  });

  it('explique l’écart en langage simple', () => {
    expect(espaces(expliquerEcart('RIA', -12_000))).toBe('Il manque 120,00 € de dépôts pour RIA sur la période.');
    expect(espaces(expliquerEcart('WU', 500))).toBe('Il y a 5,00 € de dépôts en trop pour Western Union sur la période.');
    expect(expliquerEcart(null, 0)).toMatch(/correspondent/);
  });
});
