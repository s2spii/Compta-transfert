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
    await new Promise((r) => setTimeout(r, 0));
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
    await new Promise((r) => setTimeout(r, 0));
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
    await new Promise((r) => setTimeout(r, 0));
    const apres = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(apres);
    expect(evenementPendant.annule).toBe(true);
    expect(apres.defaultPrevented).toBe(false);
    arreter();
  });
});
