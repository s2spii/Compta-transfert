import { beforeEach, describe, expect, it } from 'vitest';
import { db, viderBase } from '@/donnees/db';
import { ErreurMetier } from '@/donnees/erreurs';
import { lireParametres } from '@/donnees/parametres';
import {
  activerPin,
  desactiverPin,
  ErreurPinIncorrect,
  modifierDelaiInactivite,
  tenterDeverrouillage,
  verrouillageDisponible,
} from './verrouillage';

const PIN = '86420';

async function toutLeContenu(): Promise<string> {
  const [parametres, audit, outbox] = await Promise.all([db.parametres.toArray(), db.audit.toArray(), db.outbox.toArray()]);
  return JSON.stringify({ parametres, audit, outbox });
}

beforeEach(async () => {
  await viderBase();
});

describe('activerPin / desactiverPin', () => {
  it('active le verrouillage sans jamais stocker le PIN en clair', async () => {
    await activerPin(PIN);
    const p = await lireParametres();
    expect(p.verrouillage.actif).toBe(true);
    expect(p.verrouillage.pin?.iterations).toBeGreaterThanOrEqual(310_000);
    expect(verrouillageDisponible(p)).toBe(true);
    expect(await toutLeContenu()).not.toContain(PIN);
    const audit = await db.audit.toArray();
    expect(audit.at(-1)).toMatchObject({ action: 'verrouillage', resume: expect.stringMatching(/code PIN défini/i) as string });
  });

  it('refuse un format de PIN invalide', async () => {
    await expect(activerPin('12')).rejects.toBeInstanceOf(ErreurMetier);
    expect((await lireParametres()).verrouillage.actif).toBe(false);
  });

  it('exige l’ancien PIN pour changer de code', async () => {
    await activerPin(PIN);
    await expect(activerPin('1111')).rejects.toBeInstanceOf(ErreurPinIncorrect);
    await expect(activerPin('1111', '0000')).rejects.toBeInstanceOf(ErreurPinIncorrect);
    await activerPin('1111', PIN);
    expect((await tenterDeverrouillage('1111')).ok).toBe(true);
    expect((await tenterDeverrouillage(PIN)).ok).toBe(false);
  });

  it('un ancien PIN erroné compte comme un échec (pas de contournement de la temporisation)', async () => {
    await activerPin(PIN);
    await expect(desactiverPin('0000')).rejects.toBeInstanceOf(ErreurPinIncorrect);
    expect((await lireParametres()).verrouillage.tentativesEchouees).toBe(1);
  });

  it('désactive le verrouillage avec l’ancien PIN', async () => {
    await activerPin(PIN);
    await desactiverPin(PIN);
    const p = await lireParametres();
    expect(p.verrouillage).toMatchObject({ actif: false, pin: null, tentativesEchouees: 0, bloqueJusquA: null });
    expect(verrouillageDisponible(p)).toBe(false);
  });

  it('modifie le délai d’inactivité', async () => {
    await modifierDelaiInactivite(15);
    expect((await lireParametres()).verrouillage.delaiInactiviteMinutes).toBe(15);
  });
});

describe('tenterDeverrouillage', () => {
  const t0 = new Date('2026-12-01T10:00:00.000Z');
  const plus = (ms: number) => new Date(t0.getTime() + ms);

  beforeEach(async () => {
    await activerPin(PIN);
  });

  it('déverrouille avec le bon PIN et trace la réussite', async () => {
    expect(await tenterDeverrouillage(PIN, t0)).toEqual({ ok: true });
    const audit = await db.audit.toArray();
    expect(audit.at(-1)).toMatchObject({ action: 'verrouillage', resume: 'Déverrouillage réussi' });
  });

  it('compte les échecs, trace chacun et temporise au 5e', async () => {
    for (const restants of [4, 3, 2, 1]) {
      expect(await tenterDeverrouillage('0000', t0)).toEqual({ ok: false, motif: 'incorrect', essaisRestants: restants, bloqueJusquA: null });
    }
    expect(await tenterDeverrouillage('0000', t0)).toEqual({
      ok: false,
      motif: 'incorrect',
      essaisRestants: 0,
      bloqueJusquA: plus(30_000).toISOString(),
    });
    const echecs = (await db.audit.toArray()).filter((e) => /refusé/.test(e.resume));
    expect(echecs).toHaveLength(5);
    expect(await toutLeContenu()).not.toContain(PIN);
  });

  it('refuse toute tentative pendant la temporisation, même correcte, sans la compter', async () => {
    for (let i = 0; i < 5; i += 1) await tenterDeverrouillage('0000', t0);
    expect(await tenterDeverrouillage(PIN, plus(10_000))).toEqual({
      ok: false,
      motif: 'temporise',
      bloqueJusquA: plus(30_000).toISOString(),
    });
    expect((await lireParametres()).verrouillage.tentativesEchouees).toBe(5);
  });

  it('double la temporisation à chaque nouvel échec, puis remet à zéro après réussite', async () => {
    for (let i = 0; i < 5; i += 1) await tenterDeverrouillage('0000', t0);
    const sixieme = await tenterDeverrouillage('0000', plus(31_000));
    expect(sixieme).toMatchObject({ ok: false, motif: 'incorrect', bloqueJusquA: plus(31_000 + 60_000).toISOString() });
    expect(await tenterDeverrouillage(PIN, plus(100_000))).toEqual({ ok: true });
    const p = await lireParametres();
    expect(p.verrouillage).toMatchObject({ tentativesEchouees: 0, bloqueJusquA: null });
  });

  it('la temporisation est persistée (survit au rechargement)', async () => {
    for (let i = 0; i < 5; i += 1) await tenterDeverrouillage('0000', t0);
    const relu = await lireParametres();
    expect(relu.verrouillage.bloqueJusquA).toBe(plus(30_000).toISOString());
  });

  it('accepte tout PIN si le verrouillage n’est pas configuré', async () => {
    await desactiverPin(PIN);
    expect(await tenterDeverrouillage('0000', t0)).toEqual({ ok: true });
  });
});
