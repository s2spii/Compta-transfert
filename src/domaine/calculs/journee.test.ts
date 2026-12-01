import { describe, expect, it } from 'vitest';
import { fabriquerDepot, fabriquerJournee, fabriquerOperation, parametres } from '@/test/fabriques';
import { comparerDepotsAttendus, comparerJournees, comparerRecaps, figerCloture, recapJournee } from './journee';

const p = parametres();
const JOUR = '2026-12-01';

// Veille : WU +10 000, RIA −2 000
const veilleOps = [
  fabriquerOperation({ operateur: 'WU', dateHeure: '2026-11-30T10:00:00.000Z', montantCentimes: 10_000 }),
  fabriquerOperation({ operateur: 'RIA', type: 'RECEPTION', dateHeure: '2026-11-30T11:00:00.000Z', montantCentimes: 2_000 }),
];
// Jour : WU 2 envois (3 000 + 2 000, frais 300 + 200), 1 réception 1 500 ; MG 1 envoi 4 000
const jourOps = [
  fabriquerOperation({ operateur: 'WU', dateHeure: '2026-12-01T09:00:00.000Z', montantCentimes: 3_000, fraisCentimes: 300 }),
  fabriquerOperation({ operateur: 'WU', dateHeure: '2026-12-01T10:00:00.000Z', montantCentimes: 2_000, fraisCentimes: 200, commissionCentimes: 50 }),
  fabriquerOperation({ operateur: 'WU', type: 'RECEPTION', dateHeure: '2026-12-01T11:00:00.000Z', montantCentimes: 1_500 }),
  fabriquerOperation({ operateur: 'MG', dateHeure: '2026-12-01T12:00:00.000Z', montantCentimes: 4_000 }),
];
const autresJour = [
  fabriquerOperation({ operateur: 'WU', statut: 'brouillon', dateHeure: '2026-12-01T13:00:00.000Z', montantCentimes: 99_999 }),
  fabriquerOperation({ operateur: 'RIA', statut: 'annulee', motifAnnulation: 'erreur', dateHeure: '2026-12-01T13:30:00.000Z' }),
  fabriquerOperation({ operateur: 'RIA', devise: 'USD', dateHeure: '2026-12-01T14:00:00.000Z' }),
  fabriquerOperation({ operateur: 'MG', supprimeLe: '2026-12-01T15:00:00.000Z', dateHeure: '2026-12-01T14:30:00.000Z' }),
];
const lendemain = fabriquerOperation({ operateur: 'WU', dateHeure: '2026-12-02T09:00:00.000Z', montantCentimes: 77_700 });
const depotJour = fabriquerDepot({
  dateHeure: '2026-12-01T16:00:00.000Z',
  repartition: [
    { operateur: 'WU', montantCentimes: 5_000 },
    { operateur: 'MG', montantCentimes: 1_000 },
  ],
});

const toutes = [...veilleOps, ...jourOps, ...autresJour, lendemain];

describe('recapJournee', () => {
  it('journée sans opération : clôture = ouverture, pas de constatée', () => {
    const r = recapJournee('2026-12-10', toutes, [depotJour], undefined, p);
    expect(r.statut).toBe('ouverte');
    expect(r.nombreOperations).toBe(0);
    expect(r.parOperateur.WU.ouvertureCentimes).toBe(10_000 + 3_000 + 2_000 - 1_500 - 5_000 + 77_700);
    expect(r.parOperateur.WU.clotureCalculeeCentimes).toBe(r.parOperateur.WU.ouvertureCentimes);
    expect(r.parOperateur.WU.envois).toEqual({
      nombre: 0,
      totalCentimes: 0,
      fraisCentimes: 0,
      commissionCentimes: 0,
      impactBalanceCentimes: 0,
    });
    expect(r.parOperateur.WU.constateeCentimes).toBeNull();
    expect(r.parOperateur.WU.ecartCentimes).toBeNull();
    expect(r.aDesEcarts).toBe(false);
  });

  it('ouverture = cumul antérieur ; envois, réceptions, dépôts et clôture calculée du jour', () => {
    const r = recapJournee(JOUR, toutes, [depotJour], undefined, p);
    const wu = r.parOperateur.WU;
    expect(wu.ouvertureCentimes).toBe(10_000);
    expect(wu.envois).toEqual({
      nombre: 2,
      totalCentimes: 5_000,
      fraisCentimes: 500,
      commissionCentimes: 50,
      impactBalanceCentimes: 5_000,
    });
    expect(wu.receptions).toEqual({ nombre: 1, totalCentimes: 1_500 });
    expect(wu.depots).toEqual({ nombre: 1, totalCentimes: 5_000 });
    expect(wu.clotureCalculeeCentimes).toBe(10_000 + 5_000 - 1_500 - 5_000);

    expect(r.parOperateur.RIA.ouvertureCentimes).toBe(-2_000);
    expect(r.parOperateur.RIA.clotureCalculeeCentimes).toBe(-2_000);
    expect(r.parOperateur.MG.clotureCalculeeCentimes).toBe(4_000 - 1_000);

    expect(r.global.ouvertureCentimes).toBe(8_000);
    expect(r.global.envois.nombre).toBe(3);
    expect(r.global.envois.totalCentimes).toBe(9_000);
    expect(r.global.receptions.totalCentimes).toBe(1_500);
    expect(r.global.depots).toEqual({ nombre: 1, totalCentimes: 6_000 });
    expect(r.global.clotureCalculeeCentimes).toBe(8_500 + 3_000 - 2_000);
  });

  it('compte à part brouillons, annulées et devises non gérées ; ignore les supprimées', () => {
    const r = recapJournee(JOUR, toutes, [], undefined, p);
    expect(r.nombreOperations).toBe(7);
    expect(r.nombreValidees).toBe(5);
    expect(r.nombreBrouillons).toBe(1);
    expect(r.nombreAnnulees).toBe(1);
    expect(r.nombreDevisesNonGerees).toBe(1);
  });

  it('intègre les frais selon le paramètre de l’opérateur', () => {
    const pf = parametres({ fraisDansBalance: { WU: 'frais_moins_commission', RIA: 'aucun', MG: 'aucun' } });
    const r = recapJournee(JOUR, toutes, [], undefined, pf);
    expect(r.parOperateur.WU.envois.impactBalanceCentimes).toBe(5_000 + 500 - 50);
    expect(r.parOperateur.WU.clotureCalculeeCentimes).toBe(10_000 + 5_450 - 1_500);
  });

  it('dépôts listés mais sans effet sur la clôture si depotsReduisentBalance = false', () => {
    const r = recapJournee(JOUR, toutes, [depotJour], undefined, parametres({ depotsReduisentBalance: false }));
    expect(r.parOperateur.WU.depots.totalCentimes).toBe(5_000);
    expect(r.parOperateur.WU.clotureCalculeeCentimes).toBe(10_000 + 5_000 - 1_500);
  });

  it('constatée, écart et tolérance', () => {
    const journee = fabriquerJournee({
      jour: JOUR,
      statut: 'cloturee',
      balancesConstatees: { WU: 8_600, RIA: -2_050 },
    });
    const r = recapJournee(JOUR, toutes, [depotJour], journee, p);
    expect(r.statut).toBe('cloturee');
    expect(r.parOperateur.WU).toMatchObject({ constateeCentimes: 8_600, ecartCentimes: 100, ecartHorsTolerance: false });
    expect(r.parOperateur.RIA).toMatchObject({ constateeCentimes: -2_050, ecartCentimes: -50, ecartHorsTolerance: false });
    expect(r.parOperateur.MG).toMatchObject({ constateeCentimes: null, ecartCentimes: null, ecartHorsTolerance: false });
    expect(r.global.constateeCentimes).toBeNull();
    expect(r.global.ecartCentimes).toBe(50);
    expect(r.aDesEcarts).toBe(false);

    const r2 = recapJournee(JOUR, toutes, [depotJour], { ...journee, balancesConstatees: { WU: 8_701, RIA: -2_000, MG: 3_000 } }, p);
    expect(r2.parOperateur.WU.ecartHorsTolerance).toBe(true);
    expect(r2.global.constateeCentimes).toBe(8_701 - 2_000 + 3_000);
    expect(r2.global.ecartCentimes).toBe(201);
    expect(r2.global.ecartHorsTolerance).toBe(true);
    expect(r2.aDesEcarts).toBe(true);
  });
});

describe('comparerRecaps / comparerJournees', () => {
  it('calcule différences et variations en pourcentage', () => {
    const courant = recapJournee(JOUR, toutes, [depotJour], undefined, p);
    const reference = recapJournee('2026-11-30', toutes, [], undefined, p);
    const c = comparerRecaps(courant, reference);
    expect(c.jourReference).toBe('2026-11-30');
    expect(c.parOperateur.WU.envoisNombre).toEqual({ courant: 2, reference: 1, difference: 1, variationPourcent: 100 });
    expect(c.parOperateur.WU.envoisTotal).toEqual({ courant: 5_000, reference: 10_000, difference: -5_000, variationPourcent: -50 });
    expect(c.parOperateur.MG.envoisTotal.variationPourcent).toBeNull();
    expect(c.global.receptionsTotal.courant).toBe(1_500);
  });

  it('compare à J-1, J-7 et M-1', () => {
    const c = comparerJournees(JOUR, toutes, [depotJour], [], p);
    expect(c.veille.jourReference).toBe('2026-11-30');
    expect(c.semainePrecedente.jourReference).toBe('2026-11-24');
    expect(c.moisPrecedent.jourReference).toBe('2026-11-01');
    expect(c.veille.parOperateur.WU.envoisTotal.reference).toBe(10_000);
    expect(c.semainePrecedente.global.envoisNombre.reference).toBe(0);
  });
});

describe('comparerDepotsAttendus', () => {
  it('compare les dépôts aux mouvements nets attendus de la période', () => {
    const c = comparerDepotsAttendus({ debut: '2026-11-30', fin: JOUR }, toutes, [depotJour], p);
    expect(c.parOperateur.WU).toEqual({ attenduCentimes: 10_000 + 5_000 - 1_500, deposeCentimes: 5_000, ecartCentimes: 5_000 - 13_500 });
    expect(c.parOperateur.RIA).toEqual({ attenduCentimes: -2_000, deposeCentimes: 0, ecartCentimes: 2_000 });
    expect(c.parOperateur.MG).toEqual({ attenduCentimes: 4_000, deposeCentimes: 1_000, ecartCentimes: -3_000 });
    expect(c.global).toEqual({ attenduCentimes: 15_500, deposeCentimes: 6_000, ecartCentimes: -9_500 });
    expect(c.nombreDepots).toBe(1);
  });

  it('fonctionne aussi quand les dépôts ne réduisent pas la balance', () => {
    const c = comparerDepotsAttendus({ debut: JOUR, fin: JOUR }, toutes, [depotJour], parametres({ depotsReduisentBalance: false }));
    expect(c.parOperateur.WU.deposeCentimes).toBe(5_000);
  });

  it('exclut les dépôts annulés ou hors période', () => {
    const annule = fabriquerDepot({ dateHeure: '2026-12-01T17:00:00.000Z', statut: 'annule', motifAnnulation: 'x' });
    const hors = fabriquerDepot({ dateHeure: '2026-12-05T17:00:00.000Z' });
    const c = comparerDepotsAttendus({ debut: JOUR, fin: JOUR }, [], [annule, hors], p);
    expect(c.global.deposeCentimes).toBe(0);
    expect(c.nombreDepots).toBe(0);
  });
});

describe('montants figés à la clôture (revue #8)', () => {
  const ops = [...veilleOps, ...jourOps];
  const constatees = { WU: 8_500, RIA: -2_000, MG: 3_000 };

  it('figerCloture enregistre ouverture, totaux, clôture calculée et paramètres utilisés', () => {
    const figee = figerCloture(JOUR, ops, [depotJour], p, '2026-12-01T20:00:00.000Z');
    const recap = recapJournee(JOUR, ops, [depotJour], undefined, p);
    expect(figee).toMatchObject({
      le: '2026-12-01T20:00:00.000Z',
      devise: 'EUR',
      fraisDansBalance: p.fraisDansBalance,
      depotsReduisentBalance: true,
    });
    for (const op of ['WU', 'RIA', 'MG'] as const) {
      expect(figee.parOperateur[op]).toEqual({
        ouvertureCentimes: recap.parOperateur[op].ouvertureCentimes,
        envois: recap.parOperateur[op].envois,
        receptions: recap.parOperateur[op].receptions,
        depots: recap.parOperateur[op].depots,
        clotureCalculeeCentimes: recap.parOperateur[op].clotureCalculeeCentimes,
      });
    }
    expect(figee.global.clotureCalculeeCentimes).toBe(recap.global.clotureCalculeeCentimes);
  });

  it('une journée clôturée affiche ses montants figés même si une journée antérieure change', () => {
    const figee = figerCloture(JOUR, ops, [depotJour], p, '2026-12-01T20:00:00.000Z');
    const journee = fabriquerJournee({ jour: JOUR, statut: 'cloturee', balancesConstatees: constatees, figee });
    const avant = recapJournee(JOUR, ops, [depotJour], journee, p);
    expect(avant.parOperateur.WU.ecartCentimes).toBe(0);
    expect(avant.figee).toBe(true);
    expect(avant.ecartDepuisCloture).toEqual({
      parOperateur: { WU: 0, RIA: 0, MG: 0 },
      globalCentimes: 0,
      parametresModifies: false,
      montantsModifies: false,
      causes: { ecritures: false, parametres: false },
    });

    // +100 € sur la veille (journée rouverte) : la journée clôturée ne bouge pas, l'écart depuis la clôture apparaît.
    const ajout = fabriquerOperation({ operateur: 'WU', dateHeure: '2026-11-30T15:00:00.000Z', montantCentimes: 10_000 });
    const apres = recapJournee(JOUR, [...ops, ajout], [depotJour], journee, p);
    expect(apres.parOperateur.WU.ouvertureCentimes).toBe(avant.parOperateur.WU.ouvertureCentimes);
    expect(apres.parOperateur.WU.clotureCalculeeCentimes).toBe(avant.parOperateur.WU.clotureCalculeeCentimes);
    expect(apres.parOperateur.WU.ecartCentimes).toBe(0);
    expect(apres.parOperateur.WU.ecartHorsTolerance).toBe(false);
    expect(apres.aDesEcarts).toBe(false);
    expect(apres.ecartDepuisCloture).toEqual({
      parOperateur: { WU: 10_000, RIA: 0, MG: 0 },
      globalCentimes: 10_000,
      parametresModifies: false,
      montantsModifies: true,
      causes: { ecritures: true, parametres: false },
    });
  });

  it('un changement de paramètre de calcul ne modifie pas la journée clôturée, mais est signalé', () => {
    const figee = figerCloture(JOUR, ops, [depotJour], p, '2026-12-01T20:00:00.000Z');
    const journee = fabriquerJournee({ jour: JOUR, statut: 'cloturee', balancesConstatees: constatees, figee });
    const autres = parametres({ fraisDansBalance: { WU: 'frais', RIA: 'aucun', MG: 'aucun' }, depotsReduisentBalance: false });
    const r = recapJournee(JOUR, ops, [depotJour], journee, autres);
    expect(r.parOperateur.WU.clotureCalculeeCentimes).toBe(figee.parOperateur.WU.clotureCalculeeCentimes);
    expect(r.parOperateur.WU.ecartCentimes).toBe(0);
    // Recalcul : +500 de frais WU, +5 000 et +1 000 de dépôts non déduits.
    expect(r.ecartDepuisCloture).toEqual({
      parOperateur: { WU: 5_500, RIA: 0, MG: 1_000 },
      globalCentimes: 6_500,
      parametresModifies: true,
      montantsModifies: true,
      causes: { ecritures: false, parametres: true },
    });
  });

  it('un paramètre modifié sans effet sur les montants n’est pas un écart (revue K, défaut n° 5)', () => {
    const figee = figerCloture(JOUR, ops, [depotJour], p, '2026-12-01T20:00:00.000Z');
    const journee = fabriquerJournee({ jour: JOUR, statut: 'cloturee', balancesConstatees: constatees, figee });
    // Aucun envoi RIA compté : intégrer ses frais ne change aucun montant.
    const autres = parametres({ fraisDansBalance: { ...p.fraisDansBalance, RIA: 'frais' } });
    expect(recapJournee(JOUR, ops, [depotJour], journee, autres).ecartDepuisCloture).toEqual({
      parOperateur: { WU: 0, RIA: 0, MG: 0 },
      globalCentimes: 0,
      parametresModifies: true,
      montantsModifies: false,
      causes: { ecritures: false, parametres: false },
    });
  });

  it('paramètre ET écriture antérieure : les deux causes sont identifiées (défaut n° 5)', () => {
    const figee = figerCloture(JOUR, ops, [depotJour], p, '2026-12-01T20:00:00.000Z');
    const journee = fabriquerJournee({ jour: JOUR, statut: 'cloturee', balancesConstatees: constatees, figee });
    const autres = parametres({ fraisDansBalance: { ...p.fraisDansBalance, WU: 'frais' } });
    const ajout = fabriquerOperation({ operateur: 'MG', dateHeure: '2026-11-30T15:00:00.000Z', montantCentimes: 1_000 });
    expect(recapJournee(JOUR, [...ops, ajout], [depotJour], journee, autres).ecartDepuisCloture).toEqual({
      parOperateur: { WU: 500, RIA: 0, MG: 1_000 },
      globalCentimes: 1_500,
      parametresModifies: true,
      montantsModifies: true,
      causes: { ecritures: true, parametres: true },
    });
  });

  it('une ouverture modifiée compte comme un montant modifié, même si la clôture calculée est inchangée (défaut n° 5)', () => {
    const figee = figerCloture(JOUR, ops, [depotJour], p, '2026-12-01T20:00:00.000Z');
    const journee = fabriquerJournee({ jour: JOUR, statut: 'cloturee', balancesConstatees: constatees, figee });
    // −5 € de réception WU la veille, +5 € de frais WU intégrés le jour même : la clôture ne bouge pas.
    const autres = parametres({ fraisDansBalance: { ...p.fraisDansBalance, WU: 'frais' } });
    const ajout = fabriquerOperation({ operateur: 'WU', type: 'RECEPTION', dateHeure: '2026-11-30T15:00:00.000Z', montantCentimes: 500 });
    const r = recapJournee(JOUR, [...ops, ajout], [depotJour], journee, autres);
    expect(r.ecartDepuisCloture).toEqual({
      parOperateur: { WU: 0, RIA: 0, MG: 0 },
      globalCentimes: 0,
      parametresModifies: true,
      montantsModifies: true,
      causes: { ecritures: true, parametres: true },
    });
  });

  it('une journée clôturée sans montants figés (données antérieures) reste recalculée', () => {
    const journee = fabriquerJournee({ jour: JOUR, statut: 'cloturee', balancesConstatees: constatees });
    const ajout = fabriquerOperation({ operateur: 'WU', dateHeure: '2026-11-30T15:00:00.000Z', montantCentimes: 10_000 });
    const r = recapJournee(JOUR, [...ops, ajout], [depotJour], journee, p);
    expect(r.figee).toBe(false);
    expect(r.ecartDepuisCloture).toBeNull();
    expect(r.parOperateur.WU.ecartCentimes).toBe(-10_000);
  });

  it('une journée rouverte (statut ouverte) est recalculée même si elle porte encore des montants figés', () => {
    const figee = figerCloture(JOUR, ops, [depotJour], p, '2026-12-01T20:00:00.000Z');
    const journee = fabriquerJournee({ jour: JOUR, statut: 'ouverte', balancesConstatees: constatees, figee });
    const ajout = fabriquerOperation({ operateur: 'WU', dateHeure: '2026-12-01T15:00:00.000Z', montantCentimes: 10_000 });
    const r = recapJournee(JOUR, [...ops, ajout], [depotJour], journee, p);
    expect(r.figee).toBe(false);
    expect(r.parOperateur.WU.ecartCentimes).toBe(-10_000);
  });
});
