import { beforeEach, describe, expect, it } from 'vitest';
import { viderBase } from '../db';
import {
  cleRevision,
  enregistrerCleDonnees,
  lireCleDonnees,
  lireCleDonneesBrute,
  lireEtatSynchro,
  modifierEtatSynchro,
  oublierSynchroLocale,
} from './etat';

beforeEach(async () => {
  await viderBase();
  await oublierSynchroLocale();
});

describe('état local de synchro', () => {
  it('état par défaut, modification, oubli', async () => {
    const e = await lireEtatSynchro();
    expect(e).toMatchObject({ actif: false, generation: 0, curseur: 0, raccordement: 'fait', appareilId: null });
    const m = await modifierEtatSynchro({ actif: true, curseur: 5 });
    expect(m.actif).toBe(true);
    expect((await lireEtatSynchro()).curseur).toBe(5);
    const octets = crypto.getRandomValues(new Uint8Array(32));
    await enregistrerCleDonnees(octets);
    expect(Array.from((await lireCleDonneesBrute()) ?? [])).toEqual(Array.from(octets));
    expect(await lireCleDonnees()).not.toBeNull();
    await oublierSynchroLocale();
    expect(await lireCleDonnees()).toBeNull();
    expect(await lireCleDonneesBrute()).toBeNull();
    expect((await lireEtatSynchro()).actif).toBe(false);
  });

  it('clé de révision', () => {
    expect(cleRevision('operations', 'a')).toBe('operations/a');
  });
});
