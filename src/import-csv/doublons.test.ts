import { describe, expect, it } from 'vitest';
import { fabriquerOperation } from '@/test/fabriques';
import { DetecteurDoublons, type CandidatImport } from './doublons';

const parametres = { fenetreDoublonMinutes: 10 };

const candidat = (modifs: Partial<CandidatImport> = {}): CandidatImport => ({
  numero: 2,
  operateur: 'WU',
  type: 'ENVOI',
  montantCentimes: 15_000,
  dateHeure: '2026-11-30T10:00:00.000Z',
  ...modifs,
});

const sansEspaces = (s: string | undefined) => s?.replace(/[\u202f\u00a0]/g, ' ');

describe('DetecteurDoublons — par rapport à la base', () => {
  it('doublon fort : même opérateur et même MTCN normalisé', () => {
    const existante = fabriquerOperation({ mtcn: '123-456-7890', dateHeure: '2026-11-28T09:00:00.000Z', montantCentimes: 99_00 });
    const d = new DetecteurDoublons([existante], parametres);
    const r = d.verifier(candidat({ mtcn: '123 456 7890' }));
    expect(r).toMatchObject({ niveau: 'fort', source: 'base', lignes: [] });
    expect(r?.operations.map((o) => o.id)).toEqual([existante.id]);
    expect(sansEspaces(r?.message)).toBe('Doublon certain : même MTCN qu’une opération déjà enregistrée (28/11/2026 10:00, envoi de 99,00 €).');
  });

  it('doublon fort par la référence quand il n’y a pas de MTCN', () => {
    const d = new DetecteurDoublons([fabriquerOperation({ reference: 'ab 12' })], parametres);
    expect(d.verifier(candidat({ reference: 'AB-12' }))?.message).toMatch(/^Doublon certain : même référence/);
  });

  it('doublon probable : même opérateur, type et montant à moins de 10 minutes', () => {
    const existante = fabriquerOperation({ dateHeure: '2026-11-30T10:07:00.000Z', montantCentimes: 15_000 });
    const d = new DetecteurDoublons([existante], parametres);
    const r = d.verifier(candidat());
    expect(r).toMatchObject({ niveau: 'probable', source: 'base' });
    expect(r?.message).toBe('Doublon probable : même montant et même type qu’une opération déjà enregistrée le 30/11/2026 11:07 (moins de 10 min d’écart).');
  });

  describe('ligne strictement identique à une opération enregistrée (revue #1)', () => {
    it('même opérateur, type, montant et même minute, sans MTCN ni référence : doublon CERTAIN', () => {
      const existante = fabriquerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', montantCentimes: 15_000, client: 'Client A' });
      const d = new DetecteurDoublons([existante], parametres);
      for (const dateHeure of ['2026-11-30T10:00:00.000Z', '2026-11-30T10:00:42.000Z']) {
        const r = d.verifier(candidat({ dateHeure, client: 'client a' }));
        expect(r, dateHeure).toMatchObject({ niveau: 'fort', source: 'base' });
        expect(r?.operations.map((o) => o.id)).toEqual([existante.id]);
        expect(sansEspaces(r?.message)).toBe(
          'Doublon certain : ligne identique à une opération déjà enregistrée (30/11/2026 11:00, envoi de 150,00 €) : même opérateur, type, montant, date et heure.',
        );
      }
    });

    it('reste un doublon PROBABLE si l’heure diffère d’une minute, ou si MTCN, référence ou client se contredisent', () => {
      const existante = fabriquerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', montantCentimes: 15_000, client: 'Client A' });
      const d = new DetecteurDoublons([existante], parametres);
      expect(d.verifier(candidat({ dateHeure: '2026-11-30T10:01:00.000Z' }))?.niveau).toBe('probable');
      expect(d.verifier(candidat({ client: 'Client B' }))?.niveau).toBe('probable');
      const avecMtcn = new DetecteurDoublons([fabriquerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', montantCentimes: 15_000, mtcn: '111' })], parametres);
      expect(avecMtcn.verifier(candidat({ mtcn: '222' }))?.niveau).toBe('probable');
    });

    it('deux lignes identiques DANS le même fichier restent un doublon probable (deux clients peuvent envoyer la même somme)', () => {
      const d = new DetecteurDoublons([], parametres);
      d.enregistrer(candidat({ numero: 2 }));
      expect(d.verifier(candidat({ numero: 3 }))).toMatchObject({ niveau: 'probable', source: 'fichier', lignes: [2] });
    });
  });

  it('pas de doublon hors fenêtre, pour un autre opérateur, ou avec une opération supprimée ou annulée', () => {
    const d = new DetecteurDoublons(
      [
        fabriquerOperation({ dateHeure: '2026-11-30T10:11:00.000Z' }),
        fabriquerOperation({ operateur: 'RIA', dateHeure: '2026-11-30T10:00:00.000Z', mtcn: '1' }),
        fabriquerOperation({ supprimeLe: '2026-11-30T12:00:00.000Z', mtcn: '2' }),
        fabriquerOperation({ statut: 'annulee', motifAnnulation: 'erreur', mtcn: '3' }),
      ],
      parametres,
    );
    expect(d.verifier(candidat({ montantCentimes: 10_000 }))).toBeNull();
    expect(d.verifier(candidat({ mtcn: '1', montantCentimes: 1 }))).toBeNull();
    expect(d.verifier(candidat({ mtcn: '2', montantCentimes: 1 }))).toBeNull();
    expect(d.verifier(candidat({ mtcn: '3', montantCentimes: 1 }))).toBeNull();
  });
});

describe('DetecteurDoublons — dans le fichier', () => {
  it('repère une ligne qui répète le MTCN d’une ligne précédente', () => {
    const d = new DetecteurDoublons([], parametres);
    d.enregistrer(candidat({ numero: 2, mtcn: 'X1' }));
    const r = d.verifier(candidat({ numero: 5, mtcn: 'x1', montantCentimes: 1 }));
    expect(r).toMatchObject({ niveau: 'fort', source: 'fichier', lignes: [2], operations: [] });
    expect(r?.message).toBe('Doublon certain : même MTCN que la ligne 2 du fichier.');
  });

  it('repère un doublon probable avec une ligne précédente', () => {
    const d = new DetecteurDoublons([], parametres);
    d.enregistrer(candidat({ numero: 2 }));
    const r = d.verifier(candidat({ numero: 3, dateHeure: '2026-11-30T10:05:00.000Z' }));
    expect(r).toMatchObject({ niveau: 'probable', source: 'fichier', lignes: [2] });
    expect(r?.message).toBe('Doublon probable : même montant et même type que la ligne 2, à moins de 10 min d’écart.');
  });

  it('un doublon fort l’emporte sur un doublon probable', () => {
    const d = new DetecteurDoublons([fabriquerOperation({ dateHeure: '2026-11-30T10:01:00.000Z' })], parametres);
    d.enregistrer(candidat({ numero: 2, mtcn: 'M' }));
    expect(d.verifier(candidat({ numero: 3, mtcn: 'M' }))).toMatchObject({ niveau: 'fort', source: 'fichier' });
  });

  it('reste rapide sur 10 000 lignes face à 10 000 opérations', () => {
    const existantes = Array.from({ length: 10_000 }, (_, i) =>
      fabriquerOperation({ mtcn: `B${i}`, montantCentimes: 1_000 + (i % 500), dateHeure: new Date(Date.UTC(2026, 10, 1) + i * 60_000).toISOString() }),
    );
    const d = new DetecteurDoublons(existantes, parametres);
    const debut = performance.now();
    let doublons = 0;
    for (let i = 0; i < 10_000; i++) {
      const c = candidat({ numero: i + 2, mtcn: `F${i}`, montantCentimes: 1_000 + (i % 700), dateHeure: new Date(Date.UTC(2026, 10, 20) + i * 60_000).toISOString() });
      if (d.verifier(c)) doublons++;
      d.enregistrer(c);
    }
    expect(performance.now() - debut).toBeLessThan(2_000);
    expect(doublons).toBeGreaterThanOrEqual(0);
  });
});
