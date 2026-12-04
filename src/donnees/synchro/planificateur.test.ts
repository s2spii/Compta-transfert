import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installerVerrousSimules } from '@/test/verrous';
import { db, viderBase } from '../db';
import { ErreurReseau } from './client';
import { lireEtatSynchro, modifierEtatSynchro } from './etat';
import {
  DELAI_ANTI_REBOND_MS,
  INTERVALLE_SYNCHRO_MS,
  abonnerExecution,
  demanderSynchro,
  demanderSynchroApresCompte,
  demarrerSynchroAutomatique,
  type ExecutionSynchro,
} from './planificateur';
import { NOM_VERROU_SYNCHRO, sousVerrouSynchro } from './verrou';

let arreter: (() => void) | null = null;

function definirVisibilite(valeur: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { value: valeur, configurable: true });
}
function definirEnLigne(valeur: boolean): void {
  Object.defineProperty(navigator, 'onLine', { value: valeur, configurable: true });
}

/** Laisse les promesses (Dexie, fake-indexeddb) se résoudre sans avancer l'horloge simulée. */
async function ecouler(): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await new Promise<void>((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(0);
  }
}
async function avancer(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  await ecouler();
}
async function ecrireOutbox(): Promise<void> {
  await db.outbox.add({ entite: 'operation', entiteId: 'o1', action: 'upsert', horodatage: '2026-12-01T10:00:00.000Z', version: 1 });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  definirVisibilite('visible');
  definirEnLigne(true);
  await viderBase();
  await modifierEtatSynchro({ actif: true, raccordement: 'fait', derniereErreur: null });
});

afterEach(() => {
  arreter?.();
  arreter = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'locks');
});

describe('planificateur', () => {
  it('anti-rebond : trois écritures rapprochées → un seul cycle après 3 s', async () => {
    const cycle = vi.fn(() => Promise.resolve());
    arreter = demarrerSynchroAutomatique({ synchroniser: cycle });
    await ecouler();
    cycle.mockClear();
    await ecrireOutbox();
    await avancer(1_000);
    await ecrireOutbox();
    await avancer(1_000);
    await ecrireOutbox();
    await avancer(DELAI_ANTI_REBOND_MS - 500);
    expect(cycle).not.toHaveBeenCalled();
    await avancer(600);
    expect(cycle).toHaveBeenCalledTimes(1);
  });

  it("une suppression qui vide l'outbox ne relance pas de cycle", async () => {
    await ecrireOutbox();
    const cycle = vi.fn(() => Promise.resolve());
    arreter = demarrerSynchroAutomatique({ synchroniser: cycle });
    await ecouler();
    cycle.mockClear();
    await db.outbox.clear();
    await avancer(DELAI_ANTI_REBOND_MS + 100);
    expect(cycle).not.toHaveBeenCalled();
  });

  it('deux demandes simultanées (deux onglets simulés) → un seul cycle', async () => {
    installerVerrousSimules();
    // Second « onglet » : copie indépendante du module (drapeau en mémoire distinct).
    vi.resetModules();
    const autre = await import('./planificateur');
    let fin!: () => void;
    // Comme le vrai cycle (`synchroniser`), il détient le verrou de synchronisation pendant qu'il s'exécute.
    const cycle = vi.fn(() => sousVerrouSynchro(() => new Promise<void>((r) => (fin = r))));
    arreter = demarrerSynchroAutomatique({ synchroniser: cycle });
    await ecouler();
    expect(cycle).toHaveBeenCalledTimes(1);
    const cycle2 = vi.fn(() => Promise.resolve());
    const arreter2 = autre.demarrerSynchroAutomatique({ synchroniser: cycle2 });
    await ecouler();
    expect(cycle2).not.toHaveBeenCalled();
    fin();
    await ecouler();
    arreter2();
  });

  it('le vrai cycle prend le verrou dans synchroniser() : aucun interblocage avec le planificateur', async () => {
    const verrous = installerVerrousSimules();
    const evenements: ExecutionSynchro[] = [];
    const desabonner = abonnerExecution((e) => evenements.push({ ...e }));
    // Cycle réel : sans clé de données, il échoue aussitôt, mais passe par le verrou.
    arreter = demarrerSynchroAutomatique();
    await ecouler();
    expect(await demanderSynchro()).toBeNull();
    desabonner();
    expect(evenements.at(-1)).toMatchObject({ enCours: false });
    expect(evenements.some((e) => e.erreur?.includes('Clé de données absente') === true)).toBe(true);
    expect(verrous.detenus()).toEqual([]);
  });

  it('autre onglet en plein cycle : un déclencheur automatique s’abstient, « Synchroniser maintenant » attend son tour', async () => {
    const verrous = installerVerrousSimules();
    const liberer = await verrous.detenir(NOM_VERROU_SYNCHRO);
    const cycle = vi.fn(() => Promise.resolve());
    arreter = demarrerSynchroAutomatique({ synchroniser: cycle });
    await ecouler();
    expect(cycle).not.toHaveBeenCalled();
    let fini = false;
    void demanderSynchro().then(() => (fini = true));
    await ecouler();
    expect(fini).toBe(false);
    liberer();
    await ecouler();
    expect(fini).toBe(true);
    expect(verrous.detenus()).toEqual([]);
  });

  it('dans un même onglet, deux déclencheurs simultanés → un seul cycle, puis un seul rattrapage', async () => {
    let fin!: () => void;
    const cycle = vi
      .fn<() => Promise<void>>()
      .mockImplementationOnce(() => new Promise<void>((r) => (fin = r)))
      .mockResolvedValue(undefined);
    arreter = demarrerSynchroAutomatique({ synchroniser: cycle });
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
    await ecouler();
    expect(cycle).toHaveBeenCalledTimes(1);
    fin();
    await ecouler();
    expect(cycle).toHaveBeenCalledTimes(2);
  });

  it("une écriture pendant un cycle en cours → un seul cycle de rattrapage à la fin, sans attendre 5 min", async () => {
    let fin!: () => void;
    const cycle = vi.fn(() => new Promise<void>((r) => (fin = r)));
    arreter = demarrerSynchroAutomatique({ synchroniser: cycle });
    await ecouler();
    expect(cycle).toHaveBeenCalledTimes(1);
    await ecrireOutbox();
    await avancer(DELAI_ANTI_REBOND_MS + 100); // anti-rebond écoulé pendant le cycle : ignoré
    window.dispatchEvent(new Event('focus')); // un second déclencheur ignoré : toujours un seul rattrapage
    await ecouler();
    expect(cycle).toHaveBeenCalledTimes(1);
    fin();
    await ecouler();
    expect(cycle).toHaveBeenCalledTimes(2);
    fin();
    await avancer(1_000);
    expect(cycle).toHaveBeenCalledTimes(2);
  });

  it('retour au premier plan déclenche un cycle ; hors ligne, aucun', async () => {
    const cycle = vi.fn(() => Promise.resolve());
    arreter = demarrerSynchroAutomatique({ synchroniser: cycle });
    await ecouler();
    cycle.mockClear();
    document.dispatchEvent(new Event('visibilitychange'));
    await ecouler();
    expect(cycle).toHaveBeenCalledTimes(1);
    definirEnLigne(false);
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    await ecouler();
    expect(cycle).toHaveBeenCalledTimes(1);
    definirEnLigne(true);
    window.dispatchEvent(new Event('online'));
    await ecouler();
    expect(cycle).toHaveBeenCalledTimes(2);
  });

  it('toutes les 5 min seulement si visible', async () => {
    const cycle = vi.fn(() => Promise.resolve());
    arreter = demarrerSynchroAutomatique({ synchroniser: cycle });
    await ecouler();
    cycle.mockClear();
    await avancer(INTERVALLE_SYNCHRO_MS);
    expect(cycle).toHaveBeenCalledTimes(1);
    definirVisibilite('hidden');
    await avancer(INTERVALLE_SYNCHRO_MS * 2);
    expect(cycle).toHaveBeenCalledTimes(1);
  });

  it('aucun cycle si inactif, raccordement à choisir, ou session expirée (automatique)', async () => {
    const cycle = vi.fn(() => Promise.resolve());
    await modifierEtatSynchro({ actif: false });
    arreter = demarrerSynchroAutomatique({ synchroniser: cycle });
    await ecouler();
    expect(cycle).not.toHaveBeenCalled();
    await modifierEtatSynchro({ actif: true, raccordement: 'premier' });
    window.dispatchEvent(new Event('focus'));
    await ecouler();
    expect(cycle).not.toHaveBeenCalled();
    await modifierEtatSynchro({ raccordement: 'fait', derniereErreur: 'non_connecte' });
    window.dispatchEvent(new Event('focus'));
    await ecouler();
    expect(cycle).not.toHaveBeenCalled();
  });

  it("l'arrêt retire écouteurs et minuteries", async () => {
    const cycle = vi.fn(() => Promise.resolve());
    const stop = demarrerSynchroAutomatique({ synchroniser: cycle });
    await ecouler();
    cycle.mockClear();
    stop();
    window.dispatchEvent(new Event('focus'));
    await ecrireOutbox();
    await avancer(INTERVALLE_SYNCHRO_MS);
    expect(cycle).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("une erreur d'un cycle automatique est enregistrée, jamais propagée", async () => {
    const evenements: Array<string | null> = [];
    const desabonner = abonnerExecution((e) => evenements.push(e.erreur));
    arreter = demarrerSynchroAutomatique({ synchroniser: async () => Promise.reject(new Error('boum')) });
    await ecouler();
    desabonner();
    expect(evenements).toContain('boum');
  });

  it('après un parcours du compte : le cycle en cours est attendu, puis un cycle est lancé (jamais ignoré)', async () => {
    let fin!: () => void;
    const cycle = vi.fn(() => new Promise<void>((r) => (fin = r)));
    arreter = demarrerSynchroAutomatique({ synchroniser: cycle });
    await ecouler();
    expect(cycle).toHaveBeenCalledTimes(1);
    const apresCompte = vi.fn(() => Promise.resolve());
    let termine = false;
    void demanderSynchroApresCompte({ synchroniser: apresCompte }).then(() => (termine = true));
    await ecouler();
    expect(apresCompte).not.toHaveBeenCalled();
    fin();
    await ecouler();
    expect(apresCompte).toHaveBeenCalledTimes(1);
    expect(termine).toBe(true);
  });

  it('après un parcours du compte : une erreur est notée dans l’état local (sauf réseau) et n’est jamais propagée', async () => {
    const evenements: Array<string | null> = [];
    const desabonner = abonnerExecution((e) => evenements.push(e.erreur));
    await expect(demanderSynchroApresCompte({ synchroniser: () => Promise.reject(new ErreurReseau()) })).resolves.toBeUndefined();
    expect((await lireEtatSynchro()).derniereErreur).toBeNull();
    await expect(demanderSynchroApresCompte({ synchroniser: () => Promise.reject(new Error('Panne serveur.')) })).resolves.toBeUndefined();
    desabonner();
    expect((await lireEtatSynchro()).derniereErreur).toBe('Panne serveur.');
    expect(evenements).toContain('Panne serveur.');
    // Session expirée déjà notée par le moteur : elle n'est pas écrasée.
    await modifierEtatSynchro({ derniereErreur: 'non_connecte' });
    await demanderSynchroApresCompte({ synchroniser: () => Promise.reject(new Error('Session expirée.')) });
    expect((await lireEtatSynchro()).derniereErreur).toBe('non_connecte');
  });

  it('demanderSynchro : null sans cycle possible, et ne lève pas sur erreur', async () => {
    await modifierEtatSynchro({ actif: false });
    expect(await demanderSynchro()).toBeNull();
    await modifierEtatSynchro({ actif: true, derniereErreur: 'non_connecte' });
    // Autorisé malgré non_connecte : le moteur réel échoue (pas de clé) mais rien n'est propagé.
    await expect(demanderSynchro()).resolves.toBeNull();
  });
});
