import { describe, expect, it } from 'vitest';
import { nettoyerTexte, normaliserTexteRecherche, pluriel, typographie } from './texte';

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

describe('typographie', () => {
  it('place les espaces insécables de la typographie française', () => {
    expect(typographie('Montant : 12 €')).toBe('Montant : 12 €');
    expect(typographie('Vraiment ? Oui ! Bon ; suite')).toBe('Vraiment ? Oui ! Bon ; suite');
    expect(typographie('Le fichier « releve.csv » est lu.')).toBe('Le fichier « releve.csv » est lu.');
    expect(typographie('Total : 1 234,56 €')).toBe('Total : 1 234,56 €');
  });

  it('ne touche ni aux heures, ni aux URL, ni à une ponctuation sans espace', () => {
    expect(typographie('à 14:05, voir https://exemple.fr?q=1')).toBe('à 14:05, voir https://exemple.fr?q=1');
    expect(typographie('')).toBe('');
    expect(typographie('Déjà insécable : rien à faire')).toBe('Déjà insécable : rien à faire');
  });
});
