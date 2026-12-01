import { describe, expect, it } from 'vitest';
import { nettoyerTexte, normaliserTexteRecherche, pluriel } from './texte';

describe('texte', () => {
  it('normaliserTexteRecherche retire accents, casse et espaces superflus', () => {
    expect(normaliserTexteRecherche('  Éric   DUPONT-Lefèvre ')).toBe('eric dupont-lefevre');
  });

  it('nettoyerTexte', () => {
    expect(nettoyerTexte('  abc ')).toBe('abc');
    expect(nettoyerTexte('   ')).toBeUndefined();
    expect(nettoyerTexte(null)).toBeUndefined();
    expect(nettoyerTexte(undefined)).toBeUndefined();
  });

  it('pluriel', () => {
    expect(pluriel(1, 'opération')).toBe('1 opération');
    expect(pluriel(0, 'opération')).toBe('0 opération');
    expect(pluriel(3, 'journée')).toBe('3 journées');
    expect(pluriel(2, 'travail', 'travaux')).toBe('2 travaux');
  });
});
