import { describe, expect, it } from 'vitest';
import {
  COULEURS_OPERATEUR,
  LIBELLES_OPERATEUR,
  LIBELLES_STATUT_DEPOT,
  LIBELLES_STATUT_OPERATION,
  LIBELLES_TYPE,
  estOperateur,
  libelleOperateur,
  masquerCompte,
  OPERATEURS_ORDONNES,
} from './operateurs';

describe('opérateurs', () => {
  it('liste ordonnée WU, RIA, MG', () => {
    expect(OPERATEURS_ORDONNES).toEqual(['WU', 'RIA', 'MG']);
  });

  it('libellés français', () => {
    expect(LIBELLES_OPERATEUR).toEqual({ WU: 'Western Union', RIA: 'RIA', MG: 'MoneyGram' });
    expect(libelleOperateur('MG')).toBe('MoneyGram');
    expect(LIBELLES_TYPE).toEqual({ ENVOI: 'Envoi', RECEPTION: 'Réception' });
    expect(LIBELLES_STATUT_OPERATION.validee).toBe('Validée');
    expect(LIBELLES_STATUT_DEPOT.annule).toBe('Annulé');
  });

  it('couleurs neutres distinctes (pas de chartes de marque) avec variable CSS', () => {
    const hex = Object.values(COULEURS_OPERATEUR).map((c) => c.hex);
    expect(new Set(hex).size).toBe(3);
    for (const c of Object.values(COULEURS_OPERATEUR)) {
      expect(c.css).toMatch(/^var\(--color-op-/);
      expect(c.hex).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('estOperateur', () => {
    expect(estOperateur('RIA')).toBe(true);
    expect(estOperateur('ria')).toBe(false);
    expect(estOperateur(undefined)).toBe(false);
  });
});

describe('masquerCompte (D-12)', () => {
  it('ne conserve que les 4 derniers caractères alphanumériques', () => {
    expect(masquerCompte('FR76 3000 1007 9412 3456 7890 185')).toBe('•••• 0185');
    expect(masquerCompte('12')).toBe('•••• 12');
    expect(masquerCompte('ab-cd-ef')).toBe('•••• CDEF');
  });

  it('renvoie undefined pour une saisie vide', () => {
    expect(masquerCompte('  ')).toBeUndefined();
    expect(masquerCompte(undefined)).toBeUndefined();
  });

  it('est idempotent', () => {
    expect(masquerCompte('•••• 1234')).toBe('•••• 1234');
  });
});
