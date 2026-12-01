// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, viderBase } from './db';
import { ErreurEtatInvalide, ErreurJourneeCloturee, ErreurValidation } from './erreurs';
import {
  cloturerJournee,
  estJourneeCloturee,
  joursClotures,
  listerJournees,
  obtenirJournee,
  rouvrirJournee,
  saisirConstatee,
} from './journees';

beforeEach(async () => {
  await viderBase();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-01T15:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('journées', () => {
  it('obtenirJournee renvoie une journée ouverte virtuelle sans l’enregistrer', async () => {
    const j = await obtenirJournee('2026-11-30');
    expect(j).toEqual({
      jour: '2026-11-30',
      statut: 'ouverte',
      balancesConstatees: {},
      historique: [],
      modifieLe: expect.any(String) as string,
      version: 0,
    });
    expect(await db.journees.count()).toBe(0);
  });

  it('saisirConstatee enregistre, fusionne et retire (null) les balances constatées', async () => {
    const j1 = await saisirConstatee('2026-11-30', { WU: 12_000, RIA: -500 }, 'Compté à 19h');
    expect(j1).toMatchObject({ balancesConstatees: { WU: 12_000, RIA: -500 }, commentaire: 'Compté à 19h', version: 1 });
    const j2 = await saisirConstatee('2026-11-30', { RIA: null, MG: 0 });
    expect(j2.balancesConstatees).toEqual({ WU: 12_000, MG: 0 });
    expect(j2.version).toBe(2);
    expect(j2.historique.map((h) => h.action)).toEqual(['saisie_constatee', 'saisie_constatee']);
    expect(await db.audit.where('action').equals('saisie_constatee').count()).toBe(2);
    await expect(saisirConstatee('2026-11-30', { WU: 1.5 })).rejects.toBeInstanceOf(ErreurValidation);
  });

  it('clôture une journée (une fois), refuse le futur, trace audit et outbox', async () => {
    const j = await cloturerJournee('2026-11-30', 'RAS');
    expect(j).toMatchObject({ statut: 'cloturee', clotureePar: 'Caisse 1', commentaire: 'RAS' });
    expect(j.clotureeLe).toBe('2026-12-01T15:00:00.000Z');
    expect(j.historique).toEqual([{ action: 'cloture', le: '2026-12-01T15:00:00.000Z', par: 'Caisse 1' }]);
    expect(await estJourneeCloturee('2026-11-30')).toBe(true);
    await expect(cloturerJournee('2026-11-30')).rejects.toBeInstanceOf(ErreurEtatInvalide);
    await expect(cloturerJournee('2026-12-02')).rejects.toThrow(/futur/);
    expect(await cloturerJournee('2026-12-01')).toMatchObject({ statut: 'cloturee' });
    expect(await db.audit.where('action').equals('cloture').count()).toBe(2);
    expect(await db.outbox.where('[entite+entiteId]').equals(['journee', '2026-11-30']).count()).toBe(1);
  });

  it('interdit la saisie de constatée sur une journée clôturée', async () => {
    await cloturerJournee('2026-11-30');
    await expect(saisirConstatee('2026-11-30', { WU: 1 })).rejects.toBeInstanceOf(ErreurJourneeCloturee);
  });

  it('rouvre avec une justification d’au moins 10 caractères', async () => {
    await cloturerJournee('2026-11-30');
    await expect(rouvrirJournee('2026-11-30', 'trop court')).resolves.toBeDefined();
    await cloturerJournee('2026-11-30');
    await expect(rouvrirJournee('2026-11-30', ' court  ')).rejects.toBeInstanceOf(ErreurValidation);
    const j = await rouvrirJournee('2026-11-30', 'Réception oubliée à saisir');
    expect(j.statut).toBe('ouverte');
    expect(j.historique.at(-1)).toMatchObject({ action: 'reouverture', justification: 'Réception oubliée à saisir' });
    await expect(rouvrirJournee('2026-11-30', 'Réception oubliée à saisir')).rejects.toBeInstanceOf(ErreurEtatInvalide);
    const audit = await db.audit.where('action').equals('reouverture').last();
    expect(audit?.resume).toMatch(/Réception oubliée/); // identifiants d'audit chronologiques
  });

  it('joursClotures et listerJournees', async () => {
    await cloturerJournee('2026-11-28');
    await saisirConstatee('2026-11-29', { WU: 1 });
    await cloturerJournee('2026-11-30');
    expect(await joursClotures(['2026-11-28', '2026-11-29', '2026-11-30', '2026-11-27'])).toEqual(
      new Set(['2026-11-28', '2026-11-30']),
    );
    expect((await listerJournees({ debut: '2026-11-29', fin: '2026-11-30' })).map((j) => j.jour)).toEqual([
      '2026-11-29',
      '2026-11-30',
    ]);
    expect(await listerJournees()).toHaveLength(3);
  });
});
