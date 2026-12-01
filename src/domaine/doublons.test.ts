import { describe, expect, it } from 'vitest';
import { fabriquerOperation, parametres } from '@/test/fabriques';
import {
  detecterDoublons,
  empreinteOperation,
  normaliserReference,
  referenceDoublon,
  trouverPairesDoublons,
} from './doublons';

const p = parametres();

describe('normaliserReference', () => {
  it('met en majuscules et retire espaces et tirets', () => {
    expect(normaliserReference(' ab-12 34 ')).toBe('AB1234');
    expect(normaliserReference('123\u2013456\u2014789\u00a00')).toBe('1234567890');
    expect(normaliserReference(undefined)).toBe('');
    expect(normaliserReference(null)).toBe('');
  });
});

describe('referenceDoublon / empreinteOperation (D-08)', () => {
  it('privilégie le MTCN, à défaut la référence', () => {
    expect(referenceDoublon({ mtcn: '123-456', reference: 'R1' })).toBe('123456');
    expect(referenceDoublon({ mtcn: '  ', reference: 'r-1' })).toBe('R1');
    expect(referenceDoublon({})).toBe('');
  });

  it('empreinte = operateur|type|montantCentimes|jour|refNormalisee', () => {
    expect(
      empreinteOperation({ operateur: 'WU', type: 'ENVOI', montantCentimes: 15000, jour: '2026-12-01', mtcn: '12-34' }),
    ).toBe('WU|ENVOI|15000|2026-12-01|1234');
  });
});

describe('detecterDoublons', () => {
  const existante = fabriquerOperation({
    operateur: 'WU',
    type: 'ENVOI',
    montantCentimes: 20_000,
    dateHeure: '2026-12-01T10:00:00.000Z',
    mtcn: '123-456-7890',
  });

  it('doublon fort : même opérateur et même MTCN normalisé', () => {
    const r = detecterDoublons({ ...existante, id: 'nouvelle', mtcn: '1234567890', montantCentimes: 1 }, [existante], p);
    expect(r.niveau).toBe('fort');
    expect(r.forts.map((o) => o.id)).toEqual([existante.id]);
    expect(r.probables).toEqual([]);
  });

  it('doublon fort sur la référence quand il n’y a pas de MTCN', () => {
    const a = fabriquerOperation({ operateur: 'RIA', reference: 'TX-99' });
    const r = detecterDoublons({ ...a, id: 'x', reference: 'tx 99', dateHeure: '2026-12-05T10:00:00.000Z' }, [a], p);
    expect(r.niveau).toBe('fort');
  });

  it('pas de doublon fort entre opérateurs différents ni sur référence vide', () => {
    expect(detecterDoublons({ ...existante, id: 'x', operateur: 'MG' }, [existante], p).forts).toEqual([]);
    const sansRef = fabriquerOperation({ montantCentimes: 5 });
    expect(detecterDoublons({ ...sansRef, id: 'y', montantCentimes: 6 }, [sansRef], p).niveau).toBeNull();
  });

  it('doublon probable : même opérateur, type, montant, à moins de 10 minutes', () => {
    const a = fabriquerOperation({ montantCentimes: 7_000, dateHeure: '2026-12-01T10:00:00.000Z' });
    const proche = { ...a, id: 'b', dateHeure: '2026-12-01T10:10:00.000Z' };
    const loin = { ...a, id: 'c', dateHeure: '2026-12-01T10:10:01.000Z' };
    expect(detecterDoublons(proche, [a], p).niveau).toBe('probable');
    expect(detecterDoublons(loin, [a], p).niveau).toBeNull();
    expect(detecterDoublons({ ...proche, type: 'RECEPTION' }, [a], p).niveau).toBeNull();
    expect(detecterDoublons({ ...proche, montantCentimes: 7_001 }, [a], p).niveau).toBeNull();
  });

  it('respecte la fenêtre paramétrée', () => {
    const a = fabriquerOperation({ dateHeure: '2026-12-01T10:00:00.000Z' });
    const b = { ...a, id: 'b', dateHeure: '2026-12-01T10:20:00.000Z' };
    expect(detecterDoublons(b, [a], parametres({ fenetreDoublonMinutes: 30 })).niveau).toBe('probable');
    expect(detecterDoublons(b, [a], parametres({ fenetreDoublonMinutes: 0 })).niveau).toBeNull();
  });

  it('un doublon fort n’est pas aussi compté comme probable', () => {
    const r = detecterDoublons({ ...existante, id: 'z' }, [existante], p);
    expect(r.forts).toHaveLength(1);
    expect(r.probables).toHaveLength(0);
  });

  it('ignore l’opération elle-même, les supprimées et les annulées', () => {
    const supprimee = fabriquerOperation({ ...existante, id: 's', supprimeLe: '2026-12-01T11:00:00.000Z' });
    const annulee = fabriquerOperation({ ...existante, id: 'a', statut: 'annulee', motifAnnulation: 'x' });
    expect(detecterDoublons(existante, [existante, supprimee, annulee], p).niveau).toBeNull();
  });

  it('les brouillons existants sont pris en compte', () => {
    const brouillon = fabriquerOperation({ ...existante, id: 'br', statut: 'brouillon' });
    expect(detecterDoublons({ ...existante, id: 'n' }, [brouillon], p).niveau).toBe('fort');
  });
});

describe('trouverPairesDoublons', () => {
  it('trouve les paires fortes et probables sans répétition', () => {
    const a = fabriquerOperation({ id: 'a', mtcn: '111', dateHeure: '2026-12-01T09:00:00.000Z', montantCentimes: 100 });
    const b = fabriquerOperation({ id: 'b', mtcn: '1-11', dateHeure: '2026-12-02T09:00:00.000Z', montantCentimes: 900 });
    const c = fabriquerOperation({ id: 'c', dateHeure: '2026-12-01T12:00:00.000Z', montantCentimes: 5_000 });
    const d = fabriquerOperation({ id: 'd', dateHeure: '2026-12-01T12:04:00.000Z', montantCentimes: 5_000 });
    const e = fabriquerOperation({ id: 'e', dateHeure: '2026-12-01T15:00:00.000Z', montantCentimes: 5_000 });
    const paires = trouverPairesDoublons([e, d, c, b, a], p);
    expect(paires).toEqual([
      { niveau: 'fort', ids: ['a', 'b'] },
      { niveau: 'probable', ids: ['c', 'd'] },
    ]);
  });

  it('une paire forte n’est pas répétée en probable', () => {
    const a = fabriquerOperation({ id: 'a', mtcn: '42', dateHeure: '2026-12-01T09:00:00.000Z' });
    const b = fabriquerOperation({ id: 'b', mtcn: '42', dateHeure: '2026-12-01T09:01:00.000Z' });
    expect(trouverPairesDoublons([a, b], p)).toEqual([{ niveau: 'fort', ids: ['a', 'b'] }]);
  });

  it('ignore supprimées et annulées', () => {
    const a = fabriquerOperation({ id: 'a', mtcn: '42' });
    const b = fabriquerOperation({ id: 'b', mtcn: '42', supprimeLe: '2026-12-02T00:00:00.000Z' });
    expect(trouverPairesDoublons([a, b], p)).toEqual([]);
  });
});
