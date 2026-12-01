import { describe, expect, it } from 'vitest';
import { fabriquerDepot, fabriquerOperation, parametres } from '@/test/fabriques';
import {
  agregerParPeriode,
  balancesVides,
  indexBalancesParJour,
  calculerBalances,
  estOperationComptee,
  journalBalance,
  variationOperation,
  variationsDepot,
} from './balances';

const p = parametres();

describe('variationOperation (D-05.3 à D-05.5)', () => {
  it('ENVOI : + montant (frais hors balance par défaut)', () => {
    expect(variationOperation(fabriquerOperation({ montantCentimes: 10_000, fraisCentimes: 500 }), p)).toBe(10_000);
  });

  it('RÉCEPTION : \u2212 montant, frais jamais intégrés', () => {
    const op = fabriquerOperation({ type: 'RECEPTION', montantCentimes: 4_000, fraisCentimes: 300 });
    expect(variationOperation(op, p)).toBe(-4_000);
    expect(variationOperation(op, parametres({ fraisDansBalance: { WU: 'frais', RIA: 'frais', MG: 'frais' } }))).toBe(-4_000);
  });

  it('mode « frais » : + montant + frais', () => {
    const pf = parametres({ fraisDansBalance: { WU: 'frais', RIA: 'aucun', MG: 'aucun' } });
    expect(variationOperation(fabriquerOperation({ montantCentimes: 10_000, fraisCentimes: 500 }), pf)).toBe(10_500);
    expect(
      variationOperation(fabriquerOperation({ operateur: 'RIA', montantCentimes: 10_000, fraisCentimes: 500 }), pf),
    ).toBe(10_000);
  });

  it('mode « frais_moins_commission » : + montant + frais \u2212 commission', () => {
    const pf = parametres({ fraisDansBalance: { WU: 'aucun', RIA: 'aucun', MG: 'frais_moins_commission' } });
    const op = fabriquerOperation({ operateur: 'MG', montantCentimes: 10_000, fraisCentimes: 500, commissionCentimes: 200 });
    expect(variationOperation(op, pf)).toBe(10_300);
  });

  it('ignore brouillons, annulées, supprimées et autres devises (D-05.2)', () => {
    const base = { montantCentimes: 10_000 };
    expect(variationOperation(fabriquerOperation({ ...base, statut: 'brouillon' }), p)).toBe(0);
    expect(variationOperation(fabriquerOperation({ ...base, statut: 'annulee', motifAnnulation: 'x' }), p)).toBe(0);
    expect(variationOperation(fabriquerOperation({ ...base, supprimeLe: '2026-12-02T00:00:00.000Z' }), p)).toBe(0);
    expect(variationOperation(fabriquerOperation({ ...base, devise: 'USD' }), p)).toBe(0);
    expect(estOperationComptee(fabriquerOperation({ devise: 'USD' }), p)).toBe(false);
    expect(estOperationComptee(fabriquerOperation(), p)).toBe(true);
  });
});

describe('variationsDepot (D-05.6)', () => {
  const depot = fabriquerDepot({
    repartition: [
      { operateur: 'WU', montantCentimes: 30_000 },
      { operateur: 'RIA', montantCentimes: 20_000 },
    ],
  });

  it('chaque ligne de répartition diminue la balance de l’opérateur', () => {
    expect(variationsDepot(depot, p)).toEqual([
      { operateur: 'WU', variationCentimes: -30_000, montantCentimes: 30_000 },
      { operateur: 'RIA', variationCentimes: -20_000, montantCentimes: 20_000 },
    ]);
  });

  it('aucun effet si depotsReduisentBalance = false', () => {
    expect(variationsDepot(depot, parametres({ depotsReduisentBalance: false }))).toEqual([]);
  });

  it('ignore les dépôts annulés, supprimés ou dans une autre devise', () => {
    expect(variationsDepot(fabriquerDepot({ ...depot, statut: 'annule', motifAnnulation: 'x' }), p)).toEqual([]);
    expect(variationsDepot({ ...depot, supprimeLe: '2026-12-02T00:00:00.000Z' }, p)).toEqual([]);
    expect(variationsDepot({ ...depot, devise: 'USD' }, p)).toEqual([]);
  });
});

describe('journalBalance (D-05.8)', () => {
  const e1 = fabriquerOperation({ id: 'e1', dateHeure: '2026-12-01T09:00:00.000Z', montantCentimes: 10_000, reference: 'R1' });
  const r1 = fabriquerOperation({
    id: 'r1',
    dateHeure: '2026-12-01T10:00:00.000Z',
    type: 'RECEPTION',
    montantCentimes: 25_000,
  });
  const m1 = fabriquerOperation({ id: 'm1', operateur: 'MG', dateHeure: '2026-12-01T11:00:00.000Z', montantCentimes: 5_000 });
  const d1 = fabriquerDepot({
    id: 'd1',
    dateHeure: '2026-12-01T12:00:00.000Z',
    repartition: [
      { operateur: 'WU', montantCentimes: 1_000 },
      { operateur: 'MG', montantCentimes: 2_000 },
    ],
  });
  const brouillon = fabriquerOperation({ id: 'b', statut: 'brouillon', dateHeure: '2026-12-01T09:30:00.000Z' });

  it('liste chronologique avec balances cumulées par opérateur et globale', () => {
    const journal = journalBalance([m1, brouillon, r1, e1], [d1], p);
    expect(journal.map((m) => [m.sourceId, m.operateur, m.variationCentimes, m.balanceApresCentimes, m.balanceGlobaleApresCentimes])).toEqual([
      ['e1', 'WU', 10_000, 10_000, 10_000],
      ['r1', 'WU', -25_000, -15_000, -15_000],
      ['m1', 'MG', 5_000, 5_000, -10_000],
      ['d1', 'WU', -1_000, -16_000, -11_000],
      ['d1', 'MG', -2_000, 3_000, -13_000],
    ]);
  });

  it('décrit chaque mouvement (nature, montant, référence, jour)', () => {
    const [premier, , , depot] = journalBalance([e1, r1, m1], [d1], p);
    expect(premier).toMatchObject({
      source: 'operation',
      nature: 'ENVOI',
      montantCentimes: 10_000,
      reference: 'R1',
      jour: '2026-12-01',
      horodatage: '2026-12-01T09:00:00.000Z',
    });
    expect(depot).toMatchObject({ source: 'depot', nature: 'DEPOT', montantCentimes: 1_000 });
  });

  it('départage les horodatages identiques de façon déterministe (opérations puis dépôts, puis id)', () => {
    const t = '2026-12-01T09:00:00.000Z';
    const a = fabriquerOperation({ id: 'b-op', dateHeure: t });
    const b = fabriquerOperation({ id: 'a-op', dateHeure: t });
    const d = fabriquerDepot({ id: 'a-dep', dateHeure: t });
    expect(journalBalance([a, b], [d], p).map((m) => m.sourceId)).toEqual(['a-op', 'b-op', 'a-dep']);
  });

  it('la dernière balance de chaque opérateur égale calculerBalances (somme exacte)', () => {
    const journal = journalBalance([e1, r1, m1], [d1], p);
    const balances = calculerBalances([e1, r1, m1], [d1], p);
    const dernier = journal.at(-1)!;
    expect(dernier.balanceGlobaleApresCentimes).toBe(balances.globaleCentimes);
    expect(balances.parOperateurCentimes).toEqual({ WU: -16_000, RIA: 0, MG: 3_000 });
  });

  it('journal vide sans données', () => {
    expect(journalBalance([], [], p)).toEqual([]);
  });
});

describe('calculerBalances', () => {
  it('balance initiale nulle (D-05.1)', () => {
    expect(calculerBalances([], [], p)).toEqual(balancesVides());
    expect(balancesVides()).toEqual({ parOperateurCentimes: { WU: 0, RIA: 0, MG: 0 }, globaleCentimes: 0 });
  });

  it('balance globale = somme des opérateurs (D-05.9) et peut être négative (D-05.7)', () => {
    const ops = [
      fabriquerOperation({ operateur: 'WU', montantCentimes: 10_000 }),
      fabriquerOperation({ operateur: 'RIA', type: 'RECEPTION', montantCentimes: 30_000 }),
      fabriquerOperation({ operateur: 'MG', montantCentimes: 1 }),
    ];
    expect(calculerBalances(ops, [], p)).toEqual({
      parOperateurCentimes: { WU: 10_000, RIA: -30_000, MG: 1 },
      globaleCentimes: -19_999,
    });
  });

  it('filtre par jour : jusquAuJour inclusif, avantLeJour exclusif', () => {
    const ops = [
      fabriquerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', montantCentimes: 100 }),
      fabriquerOperation({ dateHeure: '2026-12-01T10:00:00.000Z', montantCentimes: 200 }),
      fabriquerOperation({ dateHeure: '2026-12-02T10:00:00.000Z', montantCentimes: 400 }),
    ];
    const depots = [fabriquerDepot({ dateHeure: '2026-12-01T17:00:00.000Z', montantCentimes: 50 })];
    expect(calculerBalances(ops, depots, p, { jusquAuJour: '2026-12-01' }).globaleCentimes).toBe(250);
    expect(calculerBalances(ops, depots, p, { avantLeJour: '2026-12-01' }).globaleCentimes).toBe(100);
    expect(calculerBalances(ops, depots, p).globaleCentimes).toBe(650);
  });

  it('les dépôts sont sans effet quand depotsReduisentBalance = false', () => {
    const ops = [fabriquerOperation({ montantCentimes: 1_000 })];
    const depots = [fabriquerDepot({ montantCentimes: 400 })];
    expect(calculerBalances(ops, depots, parametres({ depotsReduisentBalance: false })).globaleCentimes).toBe(1_000);
    expect(calculerBalances(ops, depots, p).globaleCentimes).toBe(600);
  });
});

describe('agregerParPeriode', () => {
  const ops = [
    fabriquerOperation({ operateur: 'WU', dateHeure: '2026-11-27T10:00:00.000Z', montantCentimes: 1_000 }), // ven.
    fabriquerOperation({ operateur: 'RIA', dateHeure: '2026-11-27T11:00:00.000Z', montantCentimes: 500 }),
    fabriquerOperation({ operateur: 'WU', dateHeure: '2026-11-30T10:00:00.000Z', type: 'RECEPTION', montantCentimes: 300 }), // lun.
    fabriquerOperation({ operateur: 'MG', dateHeure: '2026-12-02T10:00:00.000Z', montantCentimes: 200 }), // mer.
  ];
  const journal = journalBalance(ops, [], p);

  it('par jour', () => {
    const points = agregerParPeriode(journal, 'jour');
    expect(points.map((x) => [x.cle, x.variationGlobaleCentimes, x.balanceFinGlobaleCentimes, x.nombreMouvements])).toEqual([
      ['2026-11-27', 1_500, 1_500, 2],
      ['2026-11-30', -300, 1_200, 1],
      ['2026-12-02', 200, 1_400, 1],
    ]);
    expect(points[0]).toMatchObject({
      debut: '2026-11-27',
      fin: '2026-11-27',
      variationParOperateurCentimes: { WU: 1_000, RIA: 500, MG: 0 },
      balanceFinParOperateurCentimes: { WU: 1_000, RIA: 500, MG: 0 },
    });
  });

  it('par semaine (lundi)', () => {
    const points = agregerParPeriode(journal, 'semaine');
    expect(points.map((x) => [x.cle, x.debut, x.fin, x.variationGlobaleCentimes, x.balanceFinGlobaleCentimes])).toEqual([
      ['2026-11-23', '2026-11-23', '2026-11-29', 1_500, 1_500],
      ['2026-11-30', '2026-11-30', '2026-12-06', -100, 1_400],
    ]);
  });

  it('par mois', () => {
    const points = agregerParPeriode(journal, 'mois');
    expect(points.map((x) => [x.cle, x.debut, x.fin, x.balanceFinParOperateurCentimes])).toEqual([
      ['2026-11', '2026-11-01', '2026-11-30', { WU: 700, RIA: 500, MG: 0 }],
      ['2026-12', '2026-12-01', '2026-12-31', { WU: 700, RIA: 500, MG: 200 }],
    ]);
  });

  it('remplit les trous en reportant la balance', () => {
    const points = agregerParPeriode(journal, 'jour', { remplirTrous: true, debut: '2026-11-26', fin: '2026-12-01' });
    expect(points.map((x) => [x.cle, x.variationGlobaleCentimes, x.balanceFinGlobaleCentimes])).toEqual([
      ['2026-11-26', 0, 0],
      ['2026-11-27', 1_500, 1_500],
      ['2026-11-28', 0, 1_500],
      ['2026-11-29', 0, 1_500],
      ['2026-11-30', -300, 1_200],
      ['2026-12-01', 0, 1_200],
    ]);
  });

  it('journal vide', () => {
    expect(agregerParPeriode([], 'mois')).toEqual([]);
  });
});

describe('indexBalancesParJour', () => {
  const ops = [
    fabriquerOperation({ operateur: 'WU', dateHeure: '2026-11-27T10:00:00.000Z', montantCentimes: 1_000 }),
    fabriquerOperation({ operateur: 'RIA', dateHeure: '2026-11-30T10:00:00.000Z', montantCentimes: 500 }),
    fabriquerOperation({ operateur: 'WU', dateHeure: '2026-12-02T10:00:00.000Z', type: 'RECEPTION', montantCentimes: 300 }),
  ];
  const depots = [fabriquerDepot({ dateHeure: '2026-11-30T17:00:00.000Z', montantCentimes: 200 })];
  const index = indexBalancesParJour(ops, depots, p);

  it('donne la balance de fin de jour identique à calculerBalances(jusquAuJour)', () => {
    for (const jour of ['2026-11-01', '2026-11-27', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2027-01-01']) {
      expect(index.finDeJour(jour)).toEqual(calculerBalances(ops, depots, p, { jusquAuJour: jour }));
    }
  });

  it('donne la balance d’ouverture identique à calculerBalances(avantLeJour)', () => {
    for (const jour of ['2026-11-27', '2026-11-30', '2026-12-02']) {
      expect(index.ouverture(jour)).toEqual(calculerBalances(ops, depots, p, { avantLeJour: jour }));
    }
  });
});

describe('agregerParPeriode : bornes et report', () => {
  const ops = [
    fabriquerOperation({ operateur: 'WU', dateHeure: '2026-10-15T10:00:00.000Z', montantCentimes: 1_000 }),
    fabriquerOperation({ operateur: 'RIA', dateHeure: '2026-11-10T10:00:00.000Z', montantCentimes: 500 }),
    fabriquerOperation({ operateur: 'WU', dateHeure: '2026-12-20T10:00:00.000Z', montantCentimes: 300 }),
  ];
  const journal = journalBalance(ops, [], p);

  it('reporte la balance antérieure à « debut » et exclut ce qui suit « fin »', () => {
    const points = agregerParPeriode(journal, 'mois', { debut: '2026-11-01', fin: '2026-11-30' });
    expect(points).toHaveLength(1);
    expect(points[0]).toMatchObject({
      cle: '2026-11',
      variationGlobaleCentimes: 500,
      balanceFinParOperateurCentimes: { WU: 1_000, RIA: 500, MG: 0 },
      balanceFinGlobaleCentimes: 1_500,
    });
  });

  it('remplit les semaines et les mois vides avec report initial', () => {
    const semaines = agregerParPeriode(journal, 'semaine', { remplirTrous: true, debut: '2026-11-02', fin: '2026-11-22' });
    expect(semaines.map((x) => [x.cle, x.balanceFinGlobaleCentimes])).toEqual([
      ['2026-11-02', 1_000],
      ['2026-11-09', 1_500],
      ['2026-11-16', 1_500],
    ]);
    const mois = agregerParPeriode(journal, 'mois', { remplirTrous: true });
    expect(mois.map((x) => [x.cle, x.nombreMouvements, x.balanceFinGlobaleCentimes])).toEqual([
      ['2026-10', 1, 1_000],
      ['2026-11', 1, 1_500],
      ['2026-12', 1, 1_800],
    ]);
  });

  it('remplirTrous sans aucune donnée ni borne renvoie une liste vide', () => {
    expect(agregerParPeriode([], 'jour', { remplirTrous: true })).toEqual([]);
  });

  it('balancesDepuisJournal équivaut à calculerBalances', async () => {
    const { balancesDepuisJournal } = await import('./balances');
    expect(balancesDepuisJournal(journal, { jusquAuJour: '2026-11-30' })).toEqual(
      calculerBalances(ops, [], p, { jusquAuJour: '2026-11-30' }),
    );
  });
});
