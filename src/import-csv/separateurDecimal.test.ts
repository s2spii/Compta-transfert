import { describe, expect, it } from 'vitest';
import { deduireSeparateursDecimaux, indiceSeparateurDecimal } from './separateurDecimal';

describe('indiceSeparateurDecimal (revue #4)', () => {
  it.each([
    ['12,34', ','],
    ['12,5', ','],
    ['0,500', ','],
    ['1234,567', ','],
    ['1.234,56', ','],
    ['1.234.567', ','],
    ['12.34', '.'],
    ['0.500', '.'],
    ['1,234.56', '.'],
    ['1,234,567', '.'],
    ['1,500', 'ambigu'],
    ['1.500', 'ambigu'],
    ['-1,500', 'ambigu'],
    ['(1.500)', 'ambigu'],
    ['1,500 €', 'ambigu'],
    ['150', null],
    ['1 500', null],
    ['abc', null],
    ['', null],
  ] as const)('« %s » → %s', (texte, attendu) => {
    expect(indiceSeparateurDecimal(texte)).toBe(attendu);
  });
});

describe('deduireSeparateursDecimaux (revue #4)', () => {
  const lignes = (...valeurs: [string, string?][]) => valeurs.map(([montant, frais]) => [montant, frais ?? '']);
  const indices = { montant: 0, frais: 1 };

  it('une colonne qui contient « 12,34 » lit « 1,500 » avec la virgule décimale', () => {
    expect(deduireSeparateursDecimaux(lignes(['12,34'], ['1,500']), indices)).toMatchObject({ montant: ',' });
  });

  it('une colonne qui contient « 250.00 » lit « 1,500 » avec le point décimal', () => {
    expect(deduireSeparateursDecimaux(lignes(['250.00'], ['1,500']), indices)).toMatchObject({ montant: '.' });
  });

  it('ne devine pas quand toutes les valeurs sont ambiguës', () => {
    expect(deduireSeparateursDecimaux(lignes(['1,500'], ['2.500'], ['150']), { montant: 0 })).toEqual({ montant: null });
  });

  it('ne tranche pas quand une colonne mélange les deux conventions', () => {
    expect(deduireSeparateursDecimaux(lignes(['12,34'], ['56.78'], ['1,500']), { montant: 0 })).toEqual({ montant: null });
  });

  it('une colonne sans indice reprend la convention des autres colonnes de montants du fichier', () => {
    expect(deduireSeparateursDecimaux(lignes(['1,500', '12.00'], ['2,000', '8.00']), indices)).toEqual({ montant: '.', frais: '.' });
  });

  it('ignore les colonnes non choisies', () => {
    expect(deduireSeparateursDecimaux(lignes(['12,34']), {})).toEqual({});
  });
});
