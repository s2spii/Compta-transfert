import { describe, expect, it } from 'vitest';
import {
  appliquerParametresSynchronises,
  choisirGagnant,
  extraireParametresSynchronises,
  fusionnerJournees,
  horodatageEnregistrement,
  type ParametresSynchronises,
} from './fusionSynchro';
import type { Journee, Parametres } from './types';

const PAR = { nomPoste: 'Poste A' };

function journee(surcharge: Partial<Journee>): Journee {
  return {
    jour: '2026-12-02',
    statut: 'ouverte',
    balancesConstatees: {},
    historique: [],
    modifieLe: '2026-12-02T10:00:00.000Z',
    version: 1,
    ...surcharge,
  };
}

function parametres(surcharge: Partial<Parametres> = {}): Parametres {
  return {
    cle: 'parametres',
    nomPoste: 'Poste local',
    deviseParDefaut: 'EUR',
    fraisDansBalance: { WU: 'aucun', RIA: 'frais', MG: 'aucun' },
    depotsReduisentBalance: false,
    seuilMontantInhabituelCentimes: 100,
    seuilSoldeNegatifCentimes: 200,
    toleranceEcartCentimes: 5,
    fenetreDoublonMinutes: 10,
    verrouillage: { actif: false } as unknown as Parametres['verrouillage'],
    rappelSauvegardeJours: 7,
    derniereSauvegardeLe: null,
    modifieLe: '2026-12-02T09:00:00.000Z',
    version: 4,
    ...surcharge,
  };
}

describe('choisirGagnant', () => {
  it('le plus récent gagne, puis la version, égalité → distant', () => {
    expect(choisirGagnant({ modifieLe: '2026-12-02T10:00:01Z' }, { modifieLe: '2026-12-02T10:00:00Z' })).toBe('local');
    expect(choisirGagnant({ modifieLe: '2026-12-02T10:00:00Z' }, { modifieLe: '2026-12-02T10:00:01Z' })).toBe('distant');
    expect(choisirGagnant({ modifieLe: 'X', version: 3 }, { modifieLe: 'X', version: 2 })).toBe('local');
    expect(choisirGagnant({ modifieLe: 'X', version: 1 }, { modifieLe: 'X', version: 2 })).toBe('distant');
    expect(choisirGagnant({ modifieLe: 'X', version: 2 }, { modifieLe: 'X', version: 2 })).toBe('distant');
    expect(choisirGagnant({ modifieLe: 'X' }, { modifieLe: 'X' })).toBe('distant');
  });
});

describe('fusionnerJournees', () => {
  const a = journee({
    statut: 'cloturee',
    version: 3,
    modifieLe: '2026-12-02T18:00:00.000Z',
    clotureeLe: '2026-12-02T18:00:00.000Z',
    historique: [
      { action: 'saisie_constatee', le: '2026-12-02T17:00:00.000Z', par: 'A' },
      { action: 'cloture', le: '2026-12-02T18:00:00.000Z', par: 'A' },
    ],
  });
  const b = journee({
    statut: 'ouverte',
    version: 5,
    modifieLe: '2026-12-02T19:00:00.000Z',
    historique: [
      { action: 'saisie_constatee', le: '2026-12-02T17:00:00.000Z', par: 'A' },
      { action: 'reouverture', le: '2026-12-02T19:00:00.000Z', par: 'B', justification: 'erreur' },
    ],
  });

  it('ne perd aucun événement et suit le plus récent', () => {
    const f = fusionnerJournees(a, b);
    expect(f.historique.map((e) => `${e.action}@${e.le}`)).toEqual([
      'saisie_constatee@2026-12-02T17:00:00.000Z',
      'cloture@2026-12-02T18:00:00.000Z',
      'reouverture@2026-12-02T19:00:00.000Z',
    ]);
    expect(f.statut).toBe('ouverte');
    expect(f.version).toBe(Math.max(a.version, b.version) + 1);
    expect(f.modifieLe).toBe('2026-12-02T19:00:00.000Z');
  });

  it('est symétrique sur le statut retenu', () => {
    expect(fusionnerJournees(b, a).statut).toBe('ouverte');
  });

  it('dédoublonne (action, le, par)', () => {
    expect(fusionnerJournees(a, a).historique).toHaveLength(a.historique.length);
  });

  it('sans historique, retient le modifieLe le plus récent', () => {
    const x = journee({ commentaire: 'x', modifieLe: '2026-12-02T11:00:00.000Z' });
    const y = journee({ commentaire: 'y', modifieLe: '2026-12-02T12:00:00.000Z' });
    expect(fusionnerJournees(x, y).commentaire).toBe('y');
  });
});

describe('paramètres synchronisés', () => {
  it('appliquerParametresSynchronises garde les champs propres à l’appareil', () => {
    const local = parametres({
      verrouillage: { actif: true, hachage: 'h', sel: 's', iterations: 1 } as unknown as Parametres['verrouillage'],
      derniereSauvegardeLe: '2026-11-01T00:00:00.000Z',
      ...PAR,
    });
    const distant = parametres({ toleranceEcartCentimes: 99, nomPoste: 'Autre', fenetreDoublonMinutes: 30 });
    const r = appliquerParametresSynchronises(local, { ...extraireParametresSynchronises(distant), modifieLe: 'T' });
    expect(r.verrouillage).toEqual(local.verrouillage);
    expect(r.nomPoste).toBe(local.nomPoste);
    expect(r.derniereSauvegardeLe).toBe(local.derniereSauvegardeLe);
    expect(r.toleranceEcartCentimes).toBe(99);
    expect(r.fenetreDoublonMinutes).toBe(30);
    expect(r.modifieLe).toBe('T');
    expect(r.version).toBe(local.version + 1);
  });

  it('ignore les clés étrangères d’un payload distant hostile', () => {
    const local = parametres({
      verrouillage: { actif: true, hachage: 'h', sel: 's', iterations: 1 } as unknown as Parametres['verrouillage'],
      derniereSauvegardeLe: '2026-11-01T00:00:00.000Z',
    });
    const hostile = {
      ...extraireParametresSynchronises(parametres({ toleranceEcartCentimes: 77 })),
      nomPoste: 'Pirate',
      verrouillage: { actif: false },
      derniereSauvegardeLe: null,
      version: 999,
      cle: 'autre',
    } as unknown as ParametresSynchronises;
    const r = appliquerParametresSynchronises(local, hostile);
    expect(r.nomPoste).toBe(local.nomPoste);
    expect(r.verrouillage).toEqual(local.verrouillage);
    expect(r.derniereSauvegardeLe).toBe(local.derniereSauvegardeLe);
    expect(r.cle).toBe('parametres');
    expect(r.version).toBe(local.version + 1);
    expect(r.toleranceEcartCentimes).toBe(77);
  });

  it('extraireParametresSynchronises exclut les champs locaux', () => {
    const e = extraireParametresSynchronises(parametres());
    expect(e).not.toHaveProperty('nomPoste');
    expect(e).not.toHaveProperty('verrouillage');
    expect(e).not.toHaveProperty('version');
    expect(e.modifieLe).toBe('2026-12-02T09:00:00.000Z');
  });
});

describe('horodatageEnregistrement', () => {
  it('prend modifieLe, sinon creeLe, sinon horodatage', () => {
    expect(horodatageEnregistrement({ modifieLe: 'M', creeLe: 'C', horodatage: 'H' })).toBe('M');
    expect(horodatageEnregistrement({ creeLe: 'C', horodatage: 'H' })).toBe('C');
    expect(horodatageEnregistrement({ horodatage: 'H' })).toBe('H');
    expect(horodatageEnregistrement({})).toBe('');
  });
});
