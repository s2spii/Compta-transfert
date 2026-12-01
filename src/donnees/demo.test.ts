// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { detecterAlertes } from '@/domaine/alertes';
import { calculerBalances } from '@/domaine/calculs/balances';
import { viderBase, db } from './db';
import { chargerDonneesDemo } from './demo';
import { ErreurDonneesExistantes } from './erreurs';
import { lireParametres } from './parametres';

beforeEach(async () => {
  await viderBase();
});

describe('chargerDonneesDemo', () => {
  const maintenant = new Date('2026-12-01T15:00:00.000Z');

  it('charge ~30 jours réalistes avec dépôts, un écart et un doublon', async () => {
    const resultat = await chargerDonneesDemo({ maintenant });
    expect(resultat.operations).toBeGreaterThan(150);
    expect(resultat.depots).toBeGreaterThanOrEqual(8);

    const operations = await db.operations.toArray();
    const jours = new Set(operations.map((o) => o.jour));
    expect(jours.size).toBeGreaterThanOrEqual(28);
    expect(new Set(operations.map((o) => o.operateur))).toEqual(new Set(['WU', 'RIA', 'MG']));
    expect(operations.every((o) => o.montantCentimes > 0 && Number.isInteger(o.montantCentimes))).toBe(true);

    const alertes = detecterAlertes({
      maintenant,
      parametres: await lireParametres(),
      operations,
      depots: await db.depots.toArray(),
      journees: await db.journees.toArray(),
      lotsImport: [],
    });
    expect(alertes.filter((a) => a.type === 'ecart_rapprochement')).toHaveLength(1);
    expect(alertes.filter((a) => a.type === 'doublon_potentiel' && a.niveau === 'critique')).toHaveLength(1);

    const balances = calculerBalances(operations, await db.depots.toArray(), await lireParametres());
    expect(Number.isInteger(balances.globaleCentimes)).toBe(true);
    expect(await db.audit.count()).toBe(1);
  });

  it('est déterministe', async () => {
    const a = await chargerDonneesDemo({ maintenant });
    const montantsA = (await db.operations.orderBy('dateHeure').toArray()).map((o) => o.montantCentimes);
    await viderBase();
    const b = await chargerDonneesDemo({ maintenant });
    const montantsB = (await db.operations.orderBy('dateHeure').toArray()).map((o) => o.montantCentimes);
    expect(b).toEqual(a);
    expect(montantsB).toEqual(montantsA);
  });

  it('refuse si la base contient déjà des opérations', async () => {
    await chargerDonneesDemo({ maintenant });
    await expect(chargerDonneesDemo({ maintenant })).rejects.toBeInstanceOf(ErreurDonneesExistantes);
  });
});
