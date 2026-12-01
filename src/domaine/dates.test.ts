import { describe, expect, it } from 'vitest';
import {
  aujourdhui,
  cleMois,
  dateHeureLocaleVersIso,
  debutMois,
  debutSemaine,
  decalerJour,
  estJourValide,
  finMois,
  finSemaine,
  formaterDateHeure,
  formaterHeure,
  formaterJour,
  heureLocale,
  jourLocal,
  joursEntre,
  memeJourMoisPrecedent,
  memeJourSemainePrecedente,
  normaliserDateHeure,
  periodePredefinie,
  veille,
} from './dates';

// Les tests tournent avec TZ=Europe/Paris (voir vitest.config.ts).

describe('jourLocal', () => {
  it('dérive le jour local (fuseau de l’appareil) d’un horodatage ISO UTC', () => {
    expect(jourLocal('2026-12-01T10:00:00.000Z')).toBe('2026-12-01');
    // 23h30 UTC le 1er = 00h30 le 2 à Paris (UTC+1 en hiver)
    expect(jourLocal('2026-12-01T23:30:00.000Z')).toBe('2026-12-02');
    // été : UTC+2
    expect(jourLocal('2026-06-30T22:30:00.000Z')).toBe('2026-07-01');
  });

  it('accepte un objet Date', () => {
    expect(jourLocal(new Date(2026, 0, 5, 12, 0))).toBe('2026-01-05');
  });

  it('lève une erreur sur une date invalide', () => {
    expect(() => jourLocal('pas une date')).toThrow(/date invalide/i);
  });
});

describe('aujourdhui et décalages', () => {
  const maintenant = new Date(2026, 11, 1, 15, 30); // mardi 1er décembre 2026

  it('aujourdhui', () => {
    expect(aujourdhui(maintenant)).toBe('2026-12-01');
  });

  it('veille, J-7, M-1', () => {
    expect(veille('2026-12-01')).toBe('2026-11-30');
    expect(veille('2026-01-01')).toBe('2025-12-31');
    expect(memeJourSemainePrecedente('2026-12-01')).toBe('2026-11-24');
    expect(memeJourMoisPrecedent('2026-12-01')).toBe('2026-11-01');
  });

  it('M-1 se cale sur le dernier jour du mois si nécessaire', () => {
    expect(memeJourMoisPrecedent('2026-03-31')).toBe('2026-02-28');
    expect(memeJourMoisPrecedent('2028-03-30')).toBe('2028-02-29');
  });

  it('decalerJour traverse les changements d’heure sans dériver', () => {
    expect(decalerJour('2026-03-28', 1)).toBe('2026-03-29');
    expect(decalerJour('2026-03-29', 1)).toBe('2026-03-30');
    expect(decalerJour('2026-10-25', -1)).toBe('2026-10-24');
    expect(decalerJour('2026-10-24', 2)).toBe('2026-10-26');
  });
});

describe('semaines et mois', () => {
  it('début/fin de semaine (lundi → dimanche)', () => {
    expect(debutSemaine('2026-12-01')).toBe('2026-11-30'); // mardi → lundi
    expect(debutSemaine('2026-11-30')).toBe('2026-11-30'); // lundi
    expect(debutSemaine('2026-12-06')).toBe('2026-11-30'); // dimanche → lundi précédent
    expect(finSemaine('2026-12-01')).toBe('2026-12-06');
  });

  it('début/fin de mois', () => {
    expect(debutMois('2026-02-14')).toBe('2026-02-01');
    expect(finMois('2026-02-14')).toBe('2026-02-28');
    expect(finMois('2028-02-01')).toBe('2028-02-29');
    expect(cleMois('2026-02-14')).toBe('2026-02');
  });

  it('joursEntre (inclusif)', () => {
    expect(joursEntre('2026-11-29', '2026-12-02')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
    expect(joursEntre('2026-12-02', '2026-12-01')).toEqual([]);
  });
});

describe('formatage français', () => {
  it('formaterJour', () => {
    expect(formaterJour('2026-12-01')).toBe('01/12/2026');
    expect(formaterJour('2026-12-01', 'long')).toBe('1 décembre 2026');
    expect(formaterJour('2026-12-01', 'complet')).toBe('mardi 1 décembre 2026');
    expect(formaterJour('2026-12-01', 'abrege')).toBe('mar. 1 déc.');
  });

  it('formaterDateHeure au format JJ/MM/AAAA HH:mm (heure locale)', () => {
    expect(formaterDateHeure('2026-12-01T13:05:00.000Z')).toBe('01/12/2026 14:05');
  });

  it('formaterHeure / heureLocale', () => {
    expect(formaterHeure('2026-12-01T08:07:00.000Z')).toBe('09:07');
    expect(heureLocale('2026-12-01T08:07:00.000Z')).toBe('09:07');
  });
});

describe('conversions', () => {
  it('dateHeureLocaleVersIso combine un jour et une heure locaux en ISO UTC', () => {
    expect(dateHeureLocaleVersIso('2026-12-01', '14:05')).toBe('2026-12-01T13:05:00.000Z');
    expect(dateHeureLocaleVersIso('2026-07-01', '00:30')).toBe('2026-06-30T22:30:00.000Z');
  });

  it('normaliserDateHeure ramène tout horodatage en ISO UTC (tri lexicographique = chronologique)', () => {
    expect(normaliserDateHeure('2026-12-01T14:05:00+01:00')).toBe('2026-12-01T13:05:00.000Z');
    expect(() => normaliserDateHeure('n’importe quoi')).toThrow(/date invalide/i);
  });

  it('estJourValide', () => {
    expect(estJourValide('2026-12-01')).toBe(true);
    expect(estJourValide('2026-02-30')).toBe(false);
    expect(estJourValide('2026-1-01')).toBe(false);
    expect(estJourValide('')).toBe(false);
  });
});

describe('periodePredefinie', () => {
  const maintenant = new Date(2026, 11, 1, 10, 0); // mardi 1er décembre 2026

  it.each([
    ['aujourdhui', '2026-12-01', '2026-12-01'],
    ['hier', '2026-11-30', '2026-11-30'],
    ['7jours', '2026-11-25', '2026-12-01'],
    ['30jours', '2026-11-02', '2026-12-01'],
    ['semaine', '2026-11-30', '2026-12-06'],
    ['semainePrecedente', '2026-11-23', '2026-11-29'],
    ['mois', '2026-12-01', '2026-12-31'],
    ['moisPrecedent', '2026-11-01', '2026-11-30'],
  ] as const)('%s → %s … %s', (nom, debut, fin) => {
    expect(periodePredefinie(nom, maintenant)).toEqual({ debut, fin });
  });
});

describe('utilitaires divers', () => {
  it('maintenantIso, estDansLeFutur, formaterMois, decalerMois', async () => {
    const { maintenantIso, estDansLeFutur, formaterMois, decalerMois, jourVersDate } = await import('./dates');
    const ref = new Date('2026-12-01T10:00:00.000Z');
    expect(maintenantIso(ref)).toBe('2026-12-01T10:00:00.000Z');
    expect(estDansLeFutur('2026-12-01T10:00:01.000Z', ref)).toBe(true);
    expect(estDansLeFutur('2026-12-01T10:00:00.000Z', ref)).toBe(false);
    expect(formaterMois('2026-12')).toBe('décembre 2026');
    expect(formaterMois('2026-02-14')).toBe('février 2026');
    expect(decalerMois('2026-01-31', 1)).toBe('2026-02-28');
    expect(() => jourVersDate('2026-13-01')).toThrow(/date invalide/i);
    expect(() => formaterJour('2026-13-01')).toThrow(/date invalide/i);
    expect(() => dateHeureLocaleVersIso('2026-12-01', '25h')).toThrow(/heure invalide/i);
  });
});
