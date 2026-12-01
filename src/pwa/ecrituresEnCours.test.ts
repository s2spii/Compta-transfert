import { afterEach, describe, expect, it } from 'vitest';
import { creerBase } from '@/donnees/db';
import { abonnerEcritures, installerSuiviEcritures, nombreEcrituresEnCours, protegerFermeture } from './ecrituresEnCours';

const bases: ReturnType<typeof creerBase>[] = [];
function nouvelleBase() {
  const base = creerBase(`suivi-${crypto.randomUUID()}`);
  installerSuiviEcritures(base);
  bases.push(base);
  return base;
}

/**
 * Attend que toutes les écritures suivies soient terminées. fake-indexeddb signale la fin d'une
 * transaction via plusieurs `setImmediate` successifs : un `setTimeout(0)` ne garantit pas que
 * l'événement « complete » / « abort » est déjà passé (l'ordre entre les phases de la boucle
 * Node dépend de la charge). On attend donc la condition elle-même, notifiée par le module.
 */
function attendreFinEcritures(): Promise<void> {
  return new Promise((resolve) => {
    if (nombreEcrituresEnCours() === 0) {
      resolve();
      return;
    }
    const desabonner = abonnerEcritures(() => {
      if (nombreEcrituresEnCours() === 0) {
        desabonner();
        resolve();
      }
    });
  });
}

afterEach(async () => {
  for (const b of bases.splice(0)) {
    b.close();
    await b.delete();
  }
});

describe('suivi des écritures en cours', () => {
  it('compte une transaction en écriture jusqu’à sa fin', async () => {
    const base = nouvelleBase();
    const observes: number[] = [];
    const desabonner = abonnerEcritures(() => observes.push(nombreEcrituresEnCours()));
    expect(nombreEcrituresEnCours()).toBe(0);
    let pendant = -1;
    await base.transaction('rw', base.journees, async () => {
      await base.journees.put({ jour: '2026-12-01', statut: 'ouverte', balancesConstatees: {}, historique: [], modifieLe: '2026-12-01T10:00:00.000Z', version: 1 });
      pendant = nombreEcrituresEnCours();
    });
    expect(pendant).toBe(1);
    await attendreFinEcritures();
    expect(nombreEcrituresEnCours()).toBe(0);
    expect(observes).toEqual([1, 0]);
    desabonner();
  });

  it('ignore les lectures', async () => {
    const base = nouvelleBase();
    const observes: number[] = [];
    const desabonner = abonnerEcritures(() => observes.push(nombreEcrituresEnCours()));
    await base.journees.toArray();
    expect(observes).toEqual([]);
    desabonner();
  });

  it('décrémente aussi quand la transaction échoue', async () => {
    const base = nouvelleBase();
    await expect(
      base.transaction('rw', base.journees, async () => {
        await base.journees.add({ jour: '2026-12-02', statut: 'ouverte', balancesConstatees: {}, historique: [], modifieLe: '2026-12-01T10:00:00.000Z', version: 1 });
        throw new Error('échec volontaire');
      }),
    ).rejects.toThrow('échec volontaire');
    await attendreFinEcritures();
    expect(nombreEcrituresEnCours()).toBe(0);
  });
});

describe('protection de fermeture', () => {
  it('avertit avant de quitter seulement pendant une écriture', async () => {
    const base = nouvelleBase();
    const arreter = protegerFermeture();
    const evenementPendant: { annule: boolean } = { annule: false };
    await base.transaction('rw', base.journees, async () => {
      await base.journees.put({ jour: '2026-12-03', statut: 'ouverte', balancesConstatees: {}, historique: [], modifieLe: '2026-12-01T10:00:00.000Z', version: 1 });
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      evenementPendant.annule = e.defaultPrevented;
    });
    await attendreFinEcritures();
    const apres = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(apres);
    expect(evenementPendant.annule).toBe(true);
    expect(apres.defaultPrevented).toBe(false);
    arreter();
  });
});
