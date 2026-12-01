// @vitest-environment node
/**
 * Revue #16 : compteur d'échecs du PIN sous concurrence (deux essais simultanés, deux onglets) et
 * jamais de réécriture d'un PIN périmé par l'enregistrement d'un échec.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { viderBase } from '@/donnees/db';
import { lireParametres } from '@/donnees/parametres';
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
