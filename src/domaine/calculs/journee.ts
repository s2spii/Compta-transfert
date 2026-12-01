/**
 * Récapitulatif et rapprochement d'une journée (D-05, section « Journée »).
 *
 * - Ouverture = balance à la fin du jour précédent (cumul de tous les mouvements antérieurs).
 * - Clôture calculée = ouverture + envois (avec part de frais) − réceptions − dépôts (si D-05.6).
 * - Écart = constatée − calculée ; hors tolérance si |écart| > `toleranceEcartCentimes`.
 * - D-19 : une journée CLÔTURÉE qui porte des montants figés (`journee.figee`) affiche ces
 *   montants (ouverture, totaux, clôture calculée) et mesure ses écarts sur la clôture figée ; le
 *   recalcul actuel n'apparaît que dans `ecartDepuisCloture`. Sans montants figés (journée
 *   clôturée avant D-19, sauvegarde v1), elle est recalculée comme avant.
 */
import { memeJourMoisPrecedent, memeJourSemainePrecedente, veille, type Jour, type Periode } from '../dates';
import { deviseGeree } from '../parametres';
import { OPERATEURS, type ClotureFigee, type Journee, type MontantsFigesJournee, type Operateur, type Parametres, type StatutJournee } from '../types';
import {
  calculerBalances,
  estDepotCompte,
  estOperationComptee,
  partFrais,
  recordOperateursVide,
  type DepotCalcul,
  type OperationCalcul,
  type ParametresCalcul,
} from './balances';

export type ParametresJournee = ParametresCalcul & Pick<Parametres, 'toleranceEcartCentimes'>;

export interface Totaux {
  nombre: number;
  totalCentimes: number;
}

export interface TotauxEnvois extends Totaux {
  fraisCentimes: number;
  commissionCentimes: number;
  /** Principal + part de frais intégrée à la balance (D-05.5). */
  impactBalanceCentimes: number;
}

export interface RecapOperateurJournee {
  ouvertureCentimes: number;
  envois: TotauxEnvois;
  receptions: Totaux;
  /** Dépôts du jour (part affectée à l'opérateur), qu'ils réduisent ou non la balance. */
  depots: Totaux;
  clotureCalculeeCentimes: number;
  constateeCentimes: number | null;
  ecartCentimes: number | null;
  ecartHorsTolerance: boolean;
}

export interface RecapJournee {
  jour: Jour;
  statut: StatutJournee;
  parOperateur: Record<Operateur, RecapOperateurJournee>;
  /**
   * Totaux globaux. `constateeCentimes` n'est renseignée que si les trois opérateurs ont une
   * constatée ; `ecartCentimes` est la somme des écarts disponibles (null si aucun).
   */
  global: RecapOperateurJournee;
  /** Opérations non supprimées du jour, tous statuts et devises confondus. */
  nombreOperations: number;
  nombreValidees: number;
  nombreBrouillons: number;
  nombreAnnulees: number;
  /** Opérations validées dans une autre devise que la devise gérée (exclues des totaux). */
  nombreDevisesNonGerees: number;
  /** Vrai si au moins un écart dépasse la tolérance. */
  aDesEcarts: boolean;
  /** D-19 : vrai si les montants affichés sont ceux figés à la clôture. */
  figee: boolean;
  /** Paramètre D-05.6 appliqué aux montants affichés (celui de la clôture pour une journée figée). */
  depotsReduisentBalance: boolean;
  /**
   * D-19 : recalcul actuel − montants figés de la clôture calculée (par opérateur et total), et
   * paramètres de calcul changés depuis la clôture. `null` si la journée n'est pas figée.
   */
  ecartDepuisCloture: EcartDepuisCloture | null;
}

export interface EcartDepuisCloture {
  /** Clôture calculée : recalcul actuel − montant figé, par opérateur. */
  parOperateur: Record<Operateur, number>;
  globalCentimes: number;
  /**
   * Vrai si `fraisDansBalance`, `depotsReduisentBalance` ou la devise ont changé depuis la
   * clôture, même sans effet sur les montants (voir `causes.parametres`).
   */
  parametresModifies: boolean;
  /**
   * Revue K (défaut n° 5) : vrai si au moins un montant recalculé (ouverture, totaux, clôture
   * calculée, par opérateur ou global) diffère du montant figé. Seul ce cas est un écart à signaler.
   */
  montantsModifies: boolean;
  /**
   * Origine de la différence (les deux sont fausses si aucun montant ne diffère) :
   * - `ecritures` : avec les paramètres de la clôture, l'historique ne donne plus les montants
   *   figés (opération ou dépôt antérieur ajouté, modifié ou retiré) ;
   * - `parametres` : les paramètres actuels donnent d'autres montants que ceux de la clôture.
   */
  causes: { ecritures: boolean; parametres: boolean };
}

/** Journée telle que la lit le récapitulatif. */
export type JourneeRecap = Pick<Journee, 'statut' | 'balancesConstatees'> & Partial<Pick<Journee, 'figee'>>;

function recapVide(ouvertureCentimes: number): RecapOperateurJournee {
  return {
    ouvertureCentimes,
    envois: { nombre: 0, totalCentimes: 0, fraisCentimes: 0, commissionCentimes: 0, impactBalanceCentimes: 0 },
    receptions: { nombre: 0, totalCentimes: 0 },
    depots: { nombre: 0, totalCentimes: 0 },
    clotureCalculeeCentimes: ouvertureCentimes,
    constateeCentimes: null,
    ecartCentimes: null,
    ecartHorsTolerance: false,
  };
}

function montantsFiges(r: RecapOperateurJournee): MontantsFigesJournee {
  return {
    ouvertureCentimes: r.ouvertureCentimes,
    envois: { ...r.envois },
    receptions: { ...r.receptions },
    depots: { ...r.depots },
    clotureCalculeeCentimes: r.clotureCalculeeCentimes,
  };
}

/**
 * Montants à figer à la clôture d'une journée (D-19) : exactement ceux du récapitulatif calculé
 * à cet instant, avec les paramètres de calcul utilisés.
 */
export function figerCloture(
  jour: Jour,
  operations: readonly OperationCalcul[],
  depots: readonly DepotCalcul[],
  parametres: ParametresCalcul,
  le: string,
): ClotureFigee {
  const recap = calculerRecap(jour, operations, depots, undefined, { ...parametres, toleranceEcartCentimes: 0 });
  const parOperateur = {} as Record<Operateur, MontantsFigesJournee>;
  for (const op of OPERATEURS) parOperateur[op] = montantsFiges(recap.parOperateur[op]);
  return {
    le,
    devise: deviseGeree(parametres),
    fraisDansBalance: { ...parametres.fraisDansBalance },
    depotsReduisentBalance: parametres.depotsReduisentBalance,
    parOperateur,
    global: montantsFiges(recap.global),
  };
}

/** Paramètres de calcul en vigueur à la clôture (ceux des montants figés). */
export function parametresDeCloture<P extends ParametresCalcul>(figee: ClotureFigee, parametres: P): P {
  return { ...parametres, deviseParDefaut: figee.devise, fraisDansBalance: { ...figee.fraisDansBalance }, depotsReduisentBalance: figee.depotsReduisentBalance };
}

function memesMontants(a: MontantsFigesJournee, b: MontantsFigesJournee): boolean {
  return (
    a.ouvertureCentimes === b.ouvertureCentimes &&
    a.clotureCalculeeCentimes === b.clotureCalculeeCentimes &&
    a.envois.nombre === b.envois.nombre &&
    a.envois.totalCentimes === b.envois.totalCentimes &&
    a.envois.fraisCentimes === b.envois.fraisCentimes &&
    a.envois.commissionCentimes === b.envois.commissionCentimes &&
    a.envois.impactBalanceCentimes === b.envois.impactBalanceCentimes &&
    a.receptions.nombre === b.receptions.nombre &&
    a.receptions.totalCentimes === b.receptions.totalCentimes &&
    a.depots.nombre === b.depots.nombre &&
    a.depots.totalCentimes === b.depots.totalCentimes
  );
}

/** Vrai si tous les montants (par opérateur et global) d'un récapitulatif égalent ceux figés. */
function egalAuxMontantsFiges(recap: Pick<RecapJournee, 'parOperateur' | 'global'>, figee: Pick<ClotureFigee, 'parOperateur' | 'global'>): boolean {
  return memesMontants(montantsFiges(recap.global), figee.global) && OPERATEURS.every((op) => memesMontants(montantsFiges(recap.parOperateur[op]), figee.parOperateur[op]));
}

function parametresDifferents(figee: ClotureFigee, parametres: ParametresCalcul): boolean {
  return (
    figee.devise !== deviseGeree(parametres) ||
    figee.depotsReduisentBalance !== parametres.depotsReduisentBalance ||
    OPERATEURS.some((op) => figee.fraisDansBalance[op] !== parametres.fraisDansBalance[op])
  );
}

function soustraire(a: MontantsFigesJournee, b: MontantsFigesJournee): MontantsFigesJournee {
  return {
    ouvertureCentimes: a.ouvertureCentimes - b.ouvertureCentimes,
    envois: {
      nombre: a.envois.nombre - b.envois.nombre,
      totalCentimes: a.envois.totalCentimes - b.envois.totalCentimes,
      fraisCentimes: a.envois.fraisCentimes - b.envois.fraisCentimes,
      commissionCentimes: a.envois.commissionCentimes - b.envois.commissionCentimes,
      impactBalanceCentimes: a.envois.impactBalanceCentimes - b.envois.impactBalanceCentimes,
    },
    receptions: { nombre: a.receptions.nombre - b.receptions.nombre, totalCentimes: a.receptions.totalCentimes - b.receptions.totalCentimes },
    depots: { nombre: a.depots.nombre - b.depots.nombre, totalCentimes: a.depots.totalCentimes - b.depots.totalCentimes },
    clotureCalculeeCentimes: a.clotureCalculeeCentimes - b.clotureCalculeeCentimes,
  };
}

const MONTANTS_NULS: MontantsFigesJournee = montantsFiges(recapVide(0));

/**
 * Revue K (défaut n° 4, D-19) : retire d'une clôture figée la part d'un sous-ensemble
 * d'opérations et de dépôts (les données de démonstration retirées). Les montants d'une journée
 * sont des sommes enregistrement par enregistrement : la part du sous-ensemble se calcule seule,
 * AVEC LES PARAMÈTRES DE LA CLÔTURE, puis se soustrait. Un écart apparu depuis la clôture
 * (écriture antérieure réelle, paramètre modifié) reste donc signalé tel quel.
 *
 * Renvoie la nouvelle clôture figée (datée `le`), ou `null` si le sous-ensemble ne contribue à
 * aucun montant de la journée.
 */
export function retirerDeClotureFigee(
  jour: Jour,
  figee: ClotureFigee,
  operations: readonly OperationCalcul[],
  depots: readonly DepotCalcul[],
  le: string,
): ClotureFigee | null {
  const parametres: ParametresJournee = {
    deviseParDefaut: figee.devise,
    fraisDansBalance: figee.fraisDansBalance,
    depotsReduisentBalance: figee.depotsReduisentBalance,
    toleranceEcartCentimes: 0,
  };
  const part = calculerRecap(jour, operations, depots, undefined, parametres);
  if (egalAuxMontantsFiges(part, { global: MONTANTS_NULS, parOperateur: { WU: MONTANTS_NULS, RIA: MONTANTS_NULS, MG: MONTANTS_NULS } })) return null;
  const parOperateur = {} as Record<Operateur, MontantsFigesJournee>;
  for (const op of OPERATEURS) parOperateur[op] = soustraire(figee.parOperateur[op], montantsFiges(part.parOperateur[op]));
  return { ...figee, le, parOperateur, global: soustraire(figee.global, montantsFiges(part.global)) };
}

/** Applique constatées et tolérance à des montants (figés ou calculés). */
function avecConstatee(base: MontantsFigesJournee, constatee: number | undefined, tolerance: number): RecapOperateurJournee {
  const r: RecapOperateurJournee = {
    ouvertureCentimes: base.ouvertureCentimes,
    envois: { ...base.envois },
    receptions: { ...base.receptions },
    depots: { ...base.depots },
    clotureCalculeeCentimes: base.clotureCalculeeCentimes,
    constateeCentimes: null,
    ecartCentimes: null,
    ecartHorsTolerance: false,
  };
  if (constatee !== undefined) {
    r.constateeCentimes = constatee;
    r.ecartCentimes = constatee - r.clotureCalculeeCentimes;
    r.ecartHorsTolerance = Math.abs(r.ecartCentimes) > tolerance;
  }
  return r;
}

/**
 * Récapitulatif d'une journée, par opérateur et global. Journée clôturée avec montants figés :
 * montants figés affichés, écarts mesurés sur la clôture figée, `ecartDepuisCloture` renseigné.
 */
export function recapJournee(
  jour: Jour,
  operations: readonly OperationCalcul[],
  depots: readonly DepotCalcul[],
  journee: JourneeRecap | undefined,
  parametres: ParametresJournee,
): RecapJournee {
  const calcule = calculerRecap(jour, operations, depots, journee, parametres);
  const figee = journee?.statut === 'cloturee' ? journee.figee : undefined;
  if (!figee) return calcule;

  const constatees = journee?.balancesConstatees ?? {};
  const tolerance = parametres.toleranceEcartCentimes;
  const parOperateur = {} as Record<Operateur, RecapOperateurJournee>;
  const ecartParOperateur = {} as Record<Operateur, number>;
  let sommeConstatees = 0;
  let nombreConstatees = 0;
  let sommeEcarts: number | null = null;
  for (const op of OPERATEURS) {
    const r = avecConstatee(figee.parOperateur[op], constatees[op], tolerance);
    parOperateur[op] = r;
    ecartParOperateur[op] = calcule.parOperateur[op].clotureCalculeeCentimes - r.clotureCalculeeCentimes;
    if (r.constateeCentimes !== null && r.ecartCentimes !== null) {
      sommeConstatees += r.constateeCentimes;
      nombreConstatees++;
      sommeEcarts = (sommeEcarts ?? 0) + r.ecartCentimes;
    }
  }
  const global = avecConstatee(figee.global, undefined, tolerance);
  global.constateeCentimes = nombreConstatees === OPERATEURS.length ? sommeConstatees : null;
  global.ecartCentimes = sommeEcarts;
  global.ecartHorsTolerance = sommeEcarts !== null && Math.abs(sommeEcarts) > tolerance;

  // Revue K (défaut n° 5) : écart réel (un montant diffère) et ses causes. Le recalcul avec les
  // paramètres de la clôture isole l'effet des écritures de celui des paramètres.
  const parametresModifies = parametresDifferents(figee, parametres);
  const montantsModifies = !egalAuxMontantsFiges(calcule, figee);
  let causes = { ecritures: false, parametres: false };
  if (montantsModifies) {
    if (!parametresModifies) causes = { ecritures: true, parametres: false };
    else {
      const avecParametresCloture = calculerRecap(jour, operations, depots, journee, parametresDeCloture(figee, parametres));
      causes = { ecritures: !egalAuxMontantsFiges(avecParametresCloture, figee), parametres: !egalAuxMontantsFiges(calcule, avecParametresCloture) };
    }
  }
  return {
    ...calcule,
    parOperateur,
    global,
    aDesEcarts: global.ecartHorsTolerance || OPERATEURS.some((op) => parOperateur[op].ecartHorsTolerance),
    figee: true,
    depotsReduisentBalance: figee.depotsReduisentBalance,
    ecartDepuisCloture: {
      parOperateur: ecartParOperateur,
      globalCentimes: calcule.global.clotureCalculeeCentimes - figee.global.clotureCalculeeCentimes,
      parametresModifies,
      montantsModifies,
      causes,
    },
  };
}

/** Récapitulatif recalculé sur l'historique (sans tenir compte des montants figés). */
function calculerRecap(
  jour: Jour,
  operations: readonly OperationCalcul[],
  depots: readonly DepotCalcul[],
  journee: JourneeRecap | undefined,
  parametres: ParametresJournee,
): RecapJournee {
  const ouverture = calculerBalances(operations, depots, parametres, { avantLeJour: jour });
  const parOperateur = {} as Record<Operateur, RecapOperateurJournee>;
  for (const op of OPERATEURS) parOperateur[op] = recapVide(ouverture.parOperateurCentimes[op]);

  let nombreOperations = 0;
  let nombreValidees = 0;
  let nombreBrouillons = 0;
  let nombreAnnulees = 0;
  let nombreDevisesNonGerees = 0;
  const devise = deviseGeree(parametres);

  for (const op of operations) {
    if (op.jour !== jour || op.supprimeLe !== null) continue;
    nombreOperations++;
    if (op.statut === 'brouillon') nombreBrouillons++;
    else if (op.statut === 'annulee') nombreAnnulees++;
    else {
      nombreValidees++;
      if (op.devise !== devise) nombreDevisesNonGerees++;
    }
    if (!estOperationComptee(op, parametres)) continue;
    const r = parOperateur[op.operateur];
    if (op.type === 'ENVOI') {
      r.envois.nombre++;
      r.envois.totalCentimes += op.montantCentimes;
      r.envois.fraisCentimes += op.fraisCentimes;
      r.envois.commissionCentimes += op.commissionCentimes;
      r.envois.impactBalanceCentimes += op.montantCentimes + partFrais(op, parametres);
    } else {
      r.receptions.nombre++;
      r.receptions.totalCentimes += op.montantCentimes;
    }
  }

  let nombreDepotsJour = 0;
  let totalDepotsJour = 0;
  for (const depot of depots) {
    if (depot.jour !== jour || !estDepotCompte(depot, parametres)) continue;
    nombreDepotsJour++;
    for (const ligne of depot.repartition) {
      parOperateur[ligne.operateur].depots.nombre++;
      parOperateur[ligne.operateur].depots.totalCentimes += ligne.montantCentimes;
      totalDepotsJour += ligne.montantCentimes;
    }
  }

  const constatees = journee?.balancesConstatees ?? {};
  const tolerance = parametres.toleranceEcartCentimes;
  const global = recapVide(ouverture.globaleCentimes);
  global.depots = { nombre: nombreDepotsJour, totalCentimes: totalDepotsJour };
  let sommeConstatees = 0;
  let nombreConstatees = 0;
  let sommeEcarts: number | null = null;

  for (const op of OPERATEURS) {
    const r = parOperateur[op];
    const depotsDeduits = parametres.depotsReduisentBalance ? r.depots.totalCentimes : 0;
    r.clotureCalculeeCentimes = r.ouvertureCentimes + r.envois.impactBalanceCentimes - r.receptions.totalCentimes - depotsDeduits;
    const constatee = constatees[op];
    if (constatee !== undefined) {
      r.constateeCentimes = constatee;
      r.ecartCentimes = constatee - r.clotureCalculeeCentimes;
      r.ecartHorsTolerance = Math.abs(r.ecartCentimes) > tolerance;
      sommeConstatees += constatee;
      nombreConstatees++;
      sommeEcarts = (sommeEcarts ?? 0) + r.ecartCentimes;
    }
    global.envois.nombre += r.envois.nombre;
    global.envois.totalCentimes += r.envois.totalCentimes;
    global.envois.fraisCentimes += r.envois.fraisCentimes;
    global.envois.commissionCentimes += r.envois.commissionCentimes;
    global.envois.impactBalanceCentimes += r.envois.impactBalanceCentimes;
    global.receptions.nombre += r.receptions.nombre;
    global.receptions.totalCentimes += r.receptions.totalCentimes;
    global.clotureCalculeeCentimes += r.clotureCalculeeCentimes - r.ouvertureCentimes;
  }
  global.constateeCentimes = nombreConstatees === OPERATEURS.length ? sommeConstatees : null;
  global.ecartCentimes = sommeEcarts;
  global.ecartHorsTolerance = sommeEcarts !== null && Math.abs(sommeEcarts) > tolerance;

  return {
    jour,
    statut: journee?.statut ?? 'ouverte',
    parOperateur,
    global,
    nombreOperations,
    nombreValidees,
    nombreBrouillons,
    nombreAnnulees,
    nombreDevisesNonGerees,
    aDesEcarts: global.ecartHorsTolerance || OPERATEURS.some((op) => parOperateur[op].ecartHorsTolerance),
    figee: false,
    depotsReduisentBalance: parametres.depotsReduisentBalance,
    ecartDepuisCloture: null,
  };
}

// ─── Comparaisons ───────────────────────────────────────────────────────────

export interface Delta {
  courant: number;
  reference: number;
  difference: number;
  /** Variation relative en % ; `null` si la référence vaut 0. */
  variationPourcent: number | null;
}

export interface ComparaisonIndicateurs {
  envoisNombre: Delta;
  envoisTotal: Delta;
  receptionsNombre: Delta;
  receptionsTotal: Delta;
  depotsTotal: Delta;
  clotureCalculee: Delta;
}

export interface ComparaisonJournees {
  jour: Jour;
  jourReference: Jour;
  parOperateur: Record<Operateur, ComparaisonIndicateurs>;
  global: ComparaisonIndicateurs;
}

function delta(courant: number, reference: number): Delta {
  return {
    courant,
    reference,
    difference: courant - reference,
    variationPourcent: reference === 0 ? null : ((courant - reference) / Math.abs(reference)) * 100,
  };
}

function comparerIndicateurs(a: RecapOperateurJournee, b: RecapOperateurJournee): ComparaisonIndicateurs {
  return {
    envoisNombre: delta(a.envois.nombre, b.envois.nombre),
    envoisTotal: delta(a.envois.totalCentimes, b.envois.totalCentimes),
    receptionsNombre: delta(a.receptions.nombre, b.receptions.nombre),
    receptionsTotal: delta(a.receptions.totalCentimes, b.receptions.totalCentimes),
    depotsTotal: delta(a.depots.totalCentimes, b.depots.totalCentimes),
    clotureCalculee: delta(a.clotureCalculeeCentimes, b.clotureCalculeeCentimes),
  };
}

/** Compare deux récapitulatifs (courant vs référence). */
export function comparerRecaps(courant: RecapJournee, reference: RecapJournee): ComparaisonJournees {
  const parOperateur = {} as Record<Operateur, ComparaisonIndicateurs>;
  for (const op of OPERATEURS) parOperateur[op] = comparerIndicateurs(courant.parOperateur[op], reference.parOperateur[op]);
  return {
    jour: courant.jour,
    jourReference: reference.jour,
    parOperateur,
    global: comparerIndicateurs(courant.global, reference.global),
  };
}

export interface ComparaisonsJournee {
  veille: ComparaisonJournees;
  semainePrecedente: ComparaisonJournees;
  moisPrecedent: ComparaisonJournees;
}

/** Compare une journée à la veille (J-1), au même jour la semaine précédente (J-7) et le mois précédent (M-1). */
export function comparerJournees(
  jour: Jour,
  operations: readonly OperationCalcul[],
  depots: readonly DepotCalcul[],
  journees: readonly (Pick<Journee, 'jour'> & JourneeRecap)[],
  parametres: ParametresJournee,
): ComparaisonsJournee {
  const parJour = new Map(journees.map((j) => [j.jour, j]));
  const recap = (j: Jour) => recapJournee(j, operations, depots, parJour.get(j), parametres);
  const courant = recap(jour);
  return {
    veille: comparerRecaps(courant, recap(veille(jour))),
    semainePrecedente: comparerRecaps(courant, recap(memeJourSemainePrecedente(jour))),
    moisPrecedent: comparerRecaps(courant, recap(memeJourMoisPrecedent(jour))),
  };
}

// ─── Dépôts vs mouvements attendus ──────────────────────────────────────────

export interface LigneDepotsAttendus {
  /** Mouvements nets de la période (envois + part de frais − réceptions). */
  attenduCentimes: number;
  /** Dépôts valides de la période affectés à l'opérateur. */
  deposeCentimes: number;
  /** Déposé − attendu (négatif : il manque des dépôts). */
  ecartCentimes: number;
}

export interface ComparaisonDepotsAttendus {
  debut: Jour;
  fin: Jour;
  parOperateur: Record<Operateur, LigneDepotsAttendus>;
  global: LigneDepotsAttendus;
  nombreDepots: number;
}

/** Compare, sur une période, les dépôts effectués aux mouvements nets attendus, par opérateur. */
export function comparerDepotsAttendus(
  periode: Periode,
  operations: readonly OperationCalcul[],
  depots: readonly DepotCalcul[],
  parametres: ParametresCalcul,
): ComparaisonDepotsAttendus {
  const dansPeriode = (j: Jour) => j >= periode.debut && j <= periode.fin;
  const attendu = recordOperateursVide();
  const depose = recordOperateursVide();
  for (const op of operations) {
    if (!dansPeriode(op.jour) || !estOperationComptee(op, parametres)) continue;
    attendu[op.operateur] += op.type === 'ENVOI' ? op.montantCentimes + partFrais(op, parametres) : -op.montantCentimes;
  }
  let nombreDepots = 0;
  for (const depot of depots) {
    if (!dansPeriode(depot.jour) || !estDepotCompte(depot, parametres)) continue;
    nombreDepots++;
    for (const l of depot.repartition) depose[l.operateur] += l.montantCentimes;
  }
  const parOperateur = {} as Record<Operateur, LigneDepotsAttendus>;
  const global: LigneDepotsAttendus = { attenduCentimes: 0, deposeCentimes: 0, ecartCentimes: 0 };
  for (const op of OPERATEURS) {
    parOperateur[op] = { attenduCentimes: attendu[op], deposeCentimes: depose[op], ecartCentimes: depose[op] - attendu[op] };
    global.attenduCentimes += attendu[op];
    global.deposeCentimes += depose[op];
  }
  global.ecartCentimes = global.deposeCentimes - global.attenduCentimes;
  return { debut: periode.debut, fin: periode.fin, parOperateur, global, nombreDepots };
}
