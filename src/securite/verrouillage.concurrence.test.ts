// @vitest-environment node
/**
 * Revue #16 : compteur d'échecs du PIN sous concurrence (deux essais simultanés, deux onglets) et
 * jamais de réécriture d'un PIN périmé par l'enregistrement d'un échec.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { viderBase } from '@/donnees/db';
import { lireParametres, mettreAJourParametres } from '@/donnees/parametres';
import * as pin from './pin';
type ModulePin = typeof pin;
import { activerPin, tenterDeverrouillage } from './verrouillage';

vi.mock('./pin', async (importOriginal) => {
  const original = await importOriginal<ModulePin>();
  return { ...original, verifierPin: vi.fn(original.verifierPin) };
});

const PIN = '86420';

/** Fait attendre la prochaine vérification de PIN jusqu'à l'ouverture de la porte. */
async function retenirProchaineVerification(): Promise<{ ouvrir: () => void }> {
  const original = (await vi.importActual<ModulePin>('./pin')).verifierPin;
  let ouvrir!: () => void;
  const porte = new Promise<void>((r) => (ouvrir = r));
  vi.mocked(pin.verifierPin).mockImplementationOnce(async (...args) => {
    await porte;
    return original(...args);
  });
  return { ouvrir };
}

beforeEach(async () => {
  await viderBase();
  vi.mocked(pin.verifierPin).mockClear();
});

describe('compteur d’échecs (revue #16)', () => {
  it('deux échecs simultanés comptent pour deux', async () => {
    await activerPin(PIN);
    const a = await retenirProchaineVerification();
    const b = await retenirProchaineVerification();
    const essais = [tenterDeverrouillage('0000'), tenterDeverrouillage('1111')];
    // Les deux essais ont lu le compteur (0) avant que l'un d'eux n'enregistre son échec.
    await vi.waitFor(() => expect(pin.verifierPin).toHaveBeenCalledTimes(2));
    a.ouvrir();
    b.ouvrir();
    await Promise.all(essais);
    expect((await lireParametres()).verrouillage.tentativesEchouees).toBe(2);
  });

  it('un échec n’écrase jamais un PIN changé entre-temps', async () => {
    await activerPin(PIN);
    const porte = await retenirProchaineVerification();
    const essai = tenterDeverrouillage('0000');
    await vi.waitFor(() => expect(pin.verifierPin).toHaveBeenCalledTimes(1));
    // Pendant la vérification, le code est changé (autre onglet, Paramètres).
    await activerPin('2222', PIN);
    porte.ouvrir();
    expect((await essai).ok).toBe(false);
    expect((await tenterDeverrouillage('2222')).ok).toBe(true);
  });
});

describe('temporisation sous concurrence (revue K, défaut n° 6)', () => {
  /** Toutes les vérifications attendent l'ouverture de la porte (essais simultanés, plusieurs onglets). */
  async function retenirToutesLesVerifications(): Promise<{ ouvrir: () => void }> {
    const original = (await vi.importActual<ModulePin>('./pin')).verifierPin;
    let ouvrir!: () => void;
    const porte = new Promise<void>((r) => (ouvrir = r));
    vi.mocked(pin.verifierPin).mockImplementation(async (...args) => {
      await porte;
      return original(...args);
    });
    return { ouvrir };
  }

  it('4 échecs puis 10 essais simultanés : un seul est vérifié, les autres sont temporisés', async () => {
    await activerPin(PIN);
    await mettreAJourParametres((p) => ({ verrouillage: { ...p.verrouillage, tentativesEchouees: 4 } }));
    const porte = await retenirToutesLesVerifications();
    try {
      // 9 mauvais codes puis le bon, soumis « en même temps ».
      const codes = ['0000', '0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008', PIN];
      const essais = codes.map((c) => tenterDeverrouillage(c));
      // Les essais refusés d'emblée se terminent sans attendre la porte.
      await vi.waitFor(async () => {
        const termines = await Promise.all(essais.map((e) => Promise.race([e.then(() => true), new Promise((r) => setTimeout(() => r(false), 5))])));
        expect(termines.filter(Boolean)).toHaveLength(codes.length - 1);
      });
      porte.ouvrir();
      const resultats = await Promise.all(essais);
      expect(pin.verifierPin).toHaveBeenCalledTimes(1);
      expect(resultats.filter((r) => !r.ok && r.motif === 'temporise')).toHaveLength(codes.length - 1);
      // Le seul essai vérifié est le premier (mauvais code) : le bon code arrivé après est temporisé.
      expect(resultats.at(-1)).toMatchObject({ ok: false, motif: 'temporise' });
      const { verrouillage } = await lireParametres();
      expect(verrouillage.tentativesEchouees).toBe(5);
      expect(verrouillage.bloqueJusquA).not.toBeNull();
    } finally {
      vi.mocked(pin.verifierPin).mockReset();
      vi.mocked(pin.verifierPin).mockImplementation((await vi.importActual<ModulePin>('./pin')).verifierPin);
    }
  });

  it('l’essai est compté avant la vérification : un essai interrompu (onglet fermé) reste compté', async () => {
    await activerPin(PIN);
    const porte = await retenirToutesLesVerifications();
    try {
      const essai = tenterDeverrouillage('0000');
      await vi.waitFor(() => expect(pin.verifierPin).toHaveBeenCalledTimes(1));
      // Pendant la vérification (PBKDF2), l'essai est déjà enregistré.
      expect((await lireParametres()).verrouillage.tentativesEchouees).toBe(1);
      porte.ouvrir();
      expect(await essai).toMatchObject({ ok: false, motif: 'incorrect', essaisRestants: 4 });
      expect((await lireParametres()).verrouillage.tentativesEchouees).toBe(1);
    } finally {
      vi.mocked(pin.verifierPin).mockReset();
      vi.mocked(pin.verifierPin).mockImplementation((await vi.importActual<ModulePin>('./pin')).verifierPin);
    }
  });

  it('un succès remet le compteur à zéro sans toucher au code PIN changé entre-temps', async () => {
    await activerPin(PIN);
    await mettreAJourParametres((p) => ({ verrouillage: { ...p.verrouillage, tentativesEchouees: 2 } }));
    const porte = await retenirProchaineVerification();
    const essai = tenterDeverrouillage(PIN);
    await vi.waitFor(() => expect(pin.verifierPin).toHaveBeenCalledTimes(1));
    // Pendant la vérification, le code est changé (autre onglet, Paramètres).
    await activerPin('2222', PIN);
    const nouveauHachage = (await lireParametres()).verrouillage.pin;
    porte.ouvrir();
    // L'ancien code ne déverrouille plus : il a été changé pendant la vérification.
    expect((await essai).ok).toBe(false);
    expect((await lireParametres()).verrouillage.pin).toEqual(nouveauHachage);
    expect((await tenterDeverrouillage('2222')).ok).toBe(true);
    expect((await lireParametres()).verrouillage.tentativesEchouees).toBe(0);
  });
});
