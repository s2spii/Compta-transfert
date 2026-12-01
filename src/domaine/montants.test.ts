import { describe, expect, it } from 'vitest';
import {
  centimesVersTexteDecimal,
  estCentimes,
  formaterMontant,
  parserMontant,
  sommeCentimes,
} from './montants';

/** Remplace les espaces fines/insécables produites par Intl par des espaces simples. */
const normaliserEspaces = (texte: string) => texte.replace(/[\u00a0\u202f]/g, ' ');

function centimes(texte: string, options?: Parameters<typeof parserMontant>[1]): number {
  const resultat = parserMontant(texte, options);
  if (!resultat.ok) throw new Error(`échec inattendu pour « ${texte} » : ${resultat.erreur}`);
  return resultat.centimes;
}

describe('parserMontant', () => {
  it.each([
    ['0', 0],
    ['12', 1200],
    ['12,5', 1250],
    ['12,50', 1250],
    ['1234.5', 123450],
    ['1 234,56', 123456],
    ['1\u00a0234,56', 123456],
    ['1\u202f234,56', 123456],
    ['1.234,56', 123456],
    ['1,234.56', 123456],
    ['1.234.567,89', 123456789],
    ['1 234 567', 123456700],
    ['-12', -1200],
    ['+12', 1200],
    ['\u221212,30', -1230],
    ['12 €', 1200],
    ['€12,30', 1230],
    ['12,30 EUR', 1230],
    ['  7,05  ', 705],
    ['(12,00)', -1200],
    [',5', 50],
    ['0,07', 7],
    ['1.234', 123400],
    ["1'234.50", 123450],
  ])('« %s » → %i centimes', (texte, attendu) => {
    expect(centimes(texte)).toBe(attendu);
  });

  it('arrondit au centime le plus proche, demi vers le haut (en valeur absolue)', () => {
    expect(centimes('1,005')).toBe(101);
    expect(centimes('1,004')).toBe(100);
    expect(centimes('2,675')).toBe(268);
    expect(centimes('-1,005')).toBe(-101);
    expect(centimes('0,999')).toBe(100);
  });

  it('interprète une virgule unique suivie de 3 chiffres comme décimale (usage français)', () => {
    expect(centimes('1,234')).toBe(123);
  });

  it('respecte un séparateur décimal imposé', () => {
    expect(centimes('1.234', { separateurDecimal: '.' })).toBe(123);
    expect(centimes('1,234', { separateurDecimal: '.' })).toBe(123400);
    expect(centimes('1.234,5', { separateurDecimal: ',' })).toBe(123450);
  });

  // Revue #4 : un premier groupe « 0 » n'est jamais un groupe de milliers.
  it('lit « 0.500 » comme 0,50 € (et non 500 €)', () => {
    expect(centimes('0.500')).toBe(50);
    expect(centimes('0,500')).toBe(50);
    expect(centimes('0.500', { separateurDecimal: '.' })).toBe(50);
    expect(centimes('-0.500')).toBe(-50);
  });

  it('refuse un groupe de milliers qui commence par 0 quand le séparateur décimal est imposé', () => {
    expect(parserMontant('0.500', { separateurDecimal: ',' }).ok).toBe(false);
    expect(parserMontant('0,500', { separateurDecimal: '.' }).ok).toBe(false);
    expect(parserMontant('01.500,00').ok).toBe(false);
  });

  // Revue #4 : convention comptable, « (12) » = −12 ; un signe entre parenthèses est contradictoire.
  it('lit « (12) » comme −12 et refuse « (-12) » ou « (+12) »', () => {
    expect(centimes('(12)')).toBe(-1200);
    expect(centimes('(12,50 €)')).toBe(-1250);
    for (const texte of ['(-12)', '(+12)', '(−12)', '(- 12,00)']) {
      const r = parserMontant(texte);
      expect(r.ok, texte).toBe(false);
      if (!r.ok) expect(r.erreur).toMatch(/montant/i);
    }
  });

  it.each([[''], ['   '], ['abc'], ['12,3,4'], ['1.2.3,4.5'], ['12-'], ['--12'], ['1e5'], ['12 34,5 6'], ['€'], ['()']])(
    'refuse « %s » avec un message en français',
    (texte) => {
      const resultat = parserMontant(texte);
      expect(resultat.ok).toBe(false);
      if (!resultat.ok) expect(resultat.erreur).toMatch(/montant/i);
    },
  );

  it('refuse un montant démesuré', () => {
    const resultat = parserMontant('99999999999999');
    expect(resultat.ok).toBe(false);
    if (!resultat.ok) expect(resultat.erreur).toMatch(/trop grand/i);
  });

  it('n’introduit pas d’erreur de virgule flottante', () => {
    expect(centimes('0,1')).toBe(10);
    expect(centimes('0,29')).toBe(29);
    expect(centimes('1,15')).toBe(115);
    expect(centimes('4,35')).toBe(435);
  });
});

describe('formaterMontant', () => {
  it('formate en euros à la française', () => {
    expect(normaliserEspaces(formaterMontant(123456))).toBe('1 234,56 €');
    expect(normaliserEspaces(formaterMontant(0))).toBe('0,00 €');
    expect(normaliserEspaces(formaterMontant(5))).toBe('0,05 €');
  });

  it('formate les montants négatifs', () => {
    expect(normaliserEspaces(formaterMontant(-1200))).toBe('-12,00 €');
  });

  it('peut forcer le signe +', () => {
    expect(normaliserEspaces(formaterMontant(1200, 'EUR', { signe: 'toujours' }))).toBe('+12,00 €');
    expect(normaliserEspaces(formaterMontant(0, 'EUR', { signe: 'toujours' }))).toBe('0,00 €');
  });

  it('gère d’autres devises', () => {
    expect(normaliserEspaces(formaterMontant(1050, 'USD'))).toBe('10,50 $US');
  });

  it('reste exact pour les grands montants', () => {
    expect(normaliserEspaces(formaterMontant(900_719_925_474_099))).toBe('9 007 199 254 740,99 €');
  });
});

describe('centimesVersTexteDecimal', () => {
  it('produit un nombre sans séparateur de milliers', () => {
    expect(centimesVersTexteDecimal(123456)).toBe('1234,56');
    expect(centimesVersTexteDecimal(-5)).toBe('-0,05');
    expect(centimesVersTexteDecimal(100, '.')).toBe('1.00');
    expect(centimesVersTexteDecimal(0)).toBe('0,00');
  });
});

describe('sommeCentimes / estCentimes', () => {
  it('additionne des entiers', () => {
    expect(sommeCentimes([100, 250, -50])).toBe(300);
    expect(sommeCentimes([])).toBe(0);
  });

  it('refuse les valeurs non entières', () => {
    expect(() => sommeCentimes([1.5])).toThrow(/centimes/i);
    expect(() => sommeCentimes([Number.NaN])).toThrow(/centimes/i);
  });

  it('détecte un dépassement d’entier sûr', () => {
    expect(() => sommeCentimes([Number.MAX_SAFE_INTEGER, 1])).toThrow(/dépassement/i);
  });

  it('estCentimes', () => {
    expect(estCentimes(12)).toBe(true);
    expect(estCentimes(-12)).toBe(true);
    expect(estCentimes(1.2)).toBe(false);
    expect(estCentimes(Number.POSITIVE_INFINITY)).toBe(false);
  });
});
