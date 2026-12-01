// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { detecterAlertes } from '@/domaine/alertes';
import { calculerBalances } from '@/domaine/calculs/balances';
import { viderBase, db } from './db';
import { chargerDonneesDemo } from './demo';
import { historiqueEntite } from './audit';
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
    // Historique complet : une création par opération et par dépôt, saisie constatée + clôture par
    // journée clôturée, et l'entrée « Chargement des données de démonstration ».
    expect(await db.audit.count()).toBe(resultat.operations + resultat.depots + 2 * resultat.journeesCloturees + 1);
    const [recente] = await db.audit.orderBy('id').reverse().limit(1).toArray();
    expect(recente).toMatchObject({ action: 'import', entite: 'systeme', horodatage: maintenant.toISOString() });
    expect(recente?.resume).toMatch(/^Chargement des données de démonstration/);
  });

  it('donne un historique à chaque opération, dépôt et journée clôturée', async () => {
    await chargerDonneesDemo({ maintenant });
    const [operation] = await db.operations.limit(1).toArray();
    const historiqueOp = await historiqueEntite('operation', operation!.id);
    expect(historiqueOp).toHaveLength(1);
    expect(historiqueOp[0]).toMatchObject({ action: 'creation', horodatage: operation!.creeLe, poste: operation!.creePar });
    expect(historiqueOp[0]?.resume).toMatch(/^Création : .*\(démonstration\)$/);

    const [depot] = await db.depots.limit(1).toArray();
    expect(await historiqueEntite('depot', depot!.id)).toHaveLength(1);

    const [journee] = await db.journees.where('statut').equals('cloturee').limit(1).toArray();
    const historiqueJour = await historiqueEntite('journee', journee!.jour);
    expect(historiqueJour.map((e) => e.action)).toEqual(['saisie_constatee', 'cloture']);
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

describe('données de démonstration séparées des vraies (revue #14)', () => {
  const maintenant = new Date('2026-12-01T15:00:00.000Z');

  it('refuse une base qui contient un dépôt, une journée ou un lot, même sans opération', async () => {
    const { creerDepot } = await import('./depots');
    await creerDepot({ dateHeure: '2026-11-20T10:00:00.000Z', montantCentimes: 1_000, repartition: [{ operateur: 'WU', montantCentimes: 1_000 }] });
    await expect(chargerDonneesDemo({ maintenant })).rejects.toBeInstanceOf(ErreurDonneesExistantes);

    await viderBase();
    const { saisirConstatee } = await import('./journees');
    await saisirConstatee('2026-11-20', { WU: 123 });
    await expect(chargerDonneesDemo({ maintenant })).rejects.toBeInstanceOf(ErreurDonneesExistantes);
    // La journée réelle n'a pas été écrasée.
    expect(await db.journees.get('2026-11-20')).toMatchObject({ balancesConstatees: { WU: 123 } });
    expect(await db.operations.count()).toBe(0);
  });

  it('marque chaque enregistrement de démonstration et fige les journées clôturées', async () => {
    await chargerDonneesDemo({ maintenant });
    expect((await db.operations.toArray()).every((o) => o.demo === true)).toBe(true);
    expect((await db.depots.toArray()).every((d) => d.demo === true)).toBe(true);
    const journees = await db.journees.toArray();
    expect(journees.every((j) => j.demo === true && j.figee !== undefined)).toBe(true);
  });

  it('retire uniquement les données de démonstration, journées clôturées comprises, avec une entrée d’audit', async () => {
    const { compterDonneesDemo, retirerDonneesDemo } = await import('./demo');
    const { creerOperation } = await import('./operations');
    const resultat = await chargerDonneesDemo({ maintenant });
    const reelle = await creerOperation({ dateHeure: '2026-12-01T14:00:00.000Z', operateur: 'MG', type: 'ENVOI', montantCentimes: 4_200 });
    const auditAvant = await db.audit.count();
    expect(await compterDonneesDemo()).toEqual({ operations: resultat.operations, depots: resultat.depots, journees: resultat.journeesCloturees });

    const retrait = await retirerDonneesDemo();

    expect(retrait).toMatchObject({ operations: resultat.operations, depots: resultat.depots, journees: resultat.journeesCloturees });
    expect(await db.operations.toArray()).toEqual([reelle]);
    expect(await db.depots.count()).toBe(0);
    expect(await db.journees.count()).toBe(0);
    expect(await compterDonneesDemo()).toEqual({ operations: 0, depots: 0, journees: 0 });
    // Audit append-only : rien n'est effacé, une entrée de retrait est ajoutée.
    expect(await db.audit.count()).toBe(auditAvant + 1);
    expect((await db.audit.toArray()).at(-1)).toMatchObject({ action: 'purge', entite: 'systeme', resume: expect.stringMatching(/Retrait des données de démonstration/) as string });
  });

  it('conserve une journée de démonstration qui contient des données réelles (marque retirée)', async () => {
    const { retirerDonneesDemo } = await import('./demo');
    const { rouvrirJournee } = await import('./journees');
    const { creerOperation } = await import('./operations');
    await chargerDonneesDemo({ maintenant });
    await rouvrirJournee('2026-11-25', 'Opération réelle oubliée');
    const reelle = await creerOperation({ dateHeure: '2026-11-25T14:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 4_200 });

    const retrait = await retirerDonneesDemo();

    expect(retrait.journeesConservees).toEqual(['2026-11-25']);
    const journee = await db.journees.get('2026-11-25');
    expect(journee).toBeDefined();
    expect(journee?.demo).toBeUndefined();
    expect(await db.operations.toArray()).toEqual([reelle]);
  });
});
