/** Exclusion de la synchronisation : file de l'onglet et verrou Web Locks entre onglets. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installerVerrousSimules, type VerrousSimules } from '@/test/verrous';
import { NOM_VERROU_SYNCHRO, sousVerrouSynchro, verrouSynchroLibre } from './verrou';

let verrous: VerrousSimules | null = null;

afterEach(() => {
  verrous?.retirer();
  verrous = null;
  vi.resetModules();
});

const attendre = () => new Promise((r) => setTimeout(r, 10));

function bloqueur() {
  let liberer!: () => void;
  const promesse = new Promise<void>((r) => (liberer = r));
  return { promesse, liberer };
}

describe('verrou de synchronisation', () => {
  it('sans navigator.locks : les travaux de l’onglet s’exécutent l’un après l’autre, même après un échec', async () => {
    const journal: string[] = [];
    const b = bloqueur();
    const premier = sousVerrouSynchro(async () => {
      journal.push('début 1');
      await b.promesse;
      journal.push('fin 1');
      throw new Error('échec 1');
    });
    const second = sousVerrouSynchro(() => {
      journal.push('2');
      return Promise.resolve(2);
    });
    await attendre();
    expect(journal).toEqual(['début 1']);
    expect(await verrouSynchroLibre()).toBe(false);
    b.liberer();
    await expect(premier).rejects.toThrow('échec 1');
    expect(await second).toBe(2);
    expect(journal).toEqual(['début 1', 'fin 1', '2']);
    expect(await verrouSynchroLibre()).toBe(true);
  });

  it('entre onglets : le second attend la fin du premier (jamais ignoré)', async () => {
    verrous = installerVerrousSimules();
    vi.resetModules();
    const autreOnglet = await import('./verrou');
    const journal: string[] = [];
    const b = bloqueur();
    const premier = sousVerrouSynchro(async () => {
      journal.push('onglet 1');
      await b.promesse;
    });
    await attendre();
    const second = autreOnglet.sousVerrouSynchro(() => {
      journal.push('onglet 2');
      return Promise.resolve();
    });
    await attendre();
    expect(journal).toEqual(['onglet 1']);
    expect(verrous.detenus()).toEqual([NOM_VERROU_SYNCHRO]);
    expect(await autreOnglet.verrouSynchroLibre()).toBe(false);
    b.liberer();
    await Promise.all([premier, second]);
    expect(journal).toEqual(['onglet 1', 'onglet 2']);
    expect(verrous.detenus()).toEqual([]);
    expect(await verrouSynchroLibre()).toBe(true);
  });

  it('un autre onglet qui détient le verrou fait attendre l’onglet courant', async () => {
    verrous = installerVerrousSimules();
    const liberer = await verrous.detenir(NOM_VERROU_SYNCHRO);
    let fait = false;
    const travail = sousVerrouSynchro(() => {
      fait = true;
      return Promise.resolve();
    });
    await attendre();
    expect(fait).toBe(false);
    liberer();
    await travail;
    expect(fait).toBe(true);
  });
});
