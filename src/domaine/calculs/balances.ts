/**
 * Calcul des balances dues aux opérateurs (D-05).
 *
 * Toute balance affichée doit être la somme exacte des mouvements de `journalBalance()`.
 */
import {
  cleMois,
  debutMois,
  debutSemaine,
  decalerJour,
  decalerMois,
  finMois,
  finSemaine,
  type Jour,
} from '../dates';
import { sommeCentimes } from '../montants';
import { deviseGeree } from '../parametres';
import { OPERATEURS, type Depot, type Operateur, type Operation, type Parametres, type TypeOperation } from '../types';

/** Paramètres utiles aux calculs (un objet `Parametres` complet convient). */
export type ParametresCalcul = Pick<Parametres, 'fraisDansBalance' | 'depotsReduisentBalance' | 'deviseParDefaut'>;

/** Champs d'une opération utilisés par les calculs. */
export type OperationCalcul = Pick<
  Operation,
  | 'id'
  | 'dateHeure'
  | 'jour'
  | 'operateur'
  | 'type'
  | 'montantCentimes'
  | 'devise'
  | 'fraisCentimes'
  | 'commissionCentimes'
  | 'statut'
  | 'supprimeLe'
> &
  Partial<Pick<Operation, 'reference' | 'mtcn' | 'client'>>;

/** Champs d'un dépôt utilisés par les calculs. */
export type DepotCalcul = Pick<
  Depot,
  'id' | 'dateHeure' | 'jour' | 'montantCentimes' | 'devise' | 'repartition' | 'statut' | 'supprimeLe'
> &
  Partial<Pick<Depot, 'reference'>>;

export interface BalancesCentimes {
  parOperateurCentimes: Record<Operateur, number>;
  globaleCentimes: number;
}

export type NatureMouvement = TypeOperation | 'DEPOT';

/** Un mouvement du journal de balance (D-05.8). */
export interface Mouvement {
  horodatage: string;
  jour: Jour;
  source: 'operation' | 'depot';
  sourceId: string;
  operateur: Operateur;
  nature: NatureMouvement;
  /** Montant principal de l'opération, ou part du dépôt affectée à l'opérateur. */
  montantCentimes: number;
  /** Frais de l'opération (0 pour un dépôt), pour information. */
  fraisCentimes: number;
  reference?: string | undefined;
  variationCentimes: number;
  balanceApresCentimes: number;
  balanceGlobaleApresCentimes: number;
}

export interface OptionsBalances {
  /** Ne compter que les mouvements dont le jour est ≤ ce jour (inclusif). */
  jusquAuJour?: Jour | undefined;
  /** Ne compter que les mouvements dont le jour est < ce jour (exclusif). */
  avantLeJour?: Jour | undefined;
}

export function balancesVides(): BalancesCentimes {
  return { parOperateurCentimes: { WU: 0, RIA: 0, MG: 0 }, globaleCentimes: 0 };
}

export function recordOperateursVide(): Record<Operateur, number> {
  return { WU: 0, RIA: 0, MG: 0 };
}

/** Vrai si l'opération compte dans la balance : validée, non supprimée, dans la devise gérée. */
export function estOperationComptee(op: OperationCalcul, parametres: ParametresCalcul): boolean {
  return op.statut === 'validee' && op.supprimeLe === null && op.devise === deviseGeree(parametres);
}

/** Vrai si le dépôt est valide, non supprimé et dans la devise gérée (indépendamment de D-05.6). */
export function estDepotCompte(depot: DepotCalcul, parametres: ParametresCalcul): boolean {
  return depot.statut === 'valide' && depot.supprimeLe === null && depot.devise === deviseGeree(parametres);
}

/** Part des frais intégrée à la balance pour un envoi (D-05.5). */
export function partFrais(op: OperationCalcul, parametres: ParametresCalcul): number {
  switch (parametres.fraisDansBalance[op.operateur]) {
    case 'aucun':
      return 0;
    case 'frais':
      return op.fraisCentimes;
    case 'frais_moins_commission':
      return op.fraisCentimes - op.commissionCentimes;
  }
}

/** Variation de balance due à une opération (0 si elle n'est pas comptée). */
export function variationOperation(op: OperationCalcul, parametres: ParametresCalcul): number {
  if (!estOperationComptee(op, parametres)) return 0;
  return op.type === 'ENVOI' ? op.montantCentimes + partFrais(op, parametres) : -op.montantCentimes;
}

export interface VariationDepot {
  operateur: Operateur;
  variationCentimes: number;
  montantCentimes: number;
}

/** Variations de balance dues à un dépôt (vide si non compté ou si `depotsReduisentBalance = false`). */
export function variationsDepot(depot: DepotCalcul, parametres: ParametresCalcul): VariationDepot[] {
  if (!parametres.depotsReduisentBalance || !estDepotCompte(depot, parametres)) return [];
  return depot.repartition.map((l) => ({
    operateur: l.operateur,
    variationCentimes: -l.montantCentimes,
    montantCentimes: l.montantCentimes,
  }));
}

type MouvementBrut = Omit<Mouvement, 'balanceApresCentimes' | 'balanceGlobaleApresCentimes'>;

function mouvementsBruts(
  operations: readonly OperationCalcul[],
  depots: readonly DepotCalcul[],
  parametres: ParametresCalcul,
): MouvementBrut[] {
  const bruts: MouvementBrut[] = [];
  for (const op of operations) {
    if (!estOperationComptee(op, parametres)) continue;
    bruts.push({
      horodatage: op.dateHeure,
      jour: op.jour,
      source: 'operation',
      sourceId: op.id,
      operateur: op.operateur,
      nature: op.type,
      montantCentimes: op.montantCentimes,
      fraisCentimes: op.fraisCentimes,
      reference: op.mtcn ?? op.reference,
      variationCentimes: variationOperation(op, parametres),
    });
  }
  for (const depot of depots) {
    for (const v of variationsDepot(depot, parametres)) {
      bruts.push({
        horodatage: depot.dateHeure,
        jour: depot.jour,
        source: 'depot',
        sourceId: depot.id,
        operateur: v.operateur,
        nature: 'DEPOT',
        montantCentimes: v.montantCentimes,
        fraisCentimes: 0,
        reference: depot.reference,
        variationCentimes: v.variationCentimes,
      });
    }
  }
  // Tri stable : horodatage, puis opérations avant dépôts, puis identifiant. Les lignes d'un même
  // dépôt gardent l'ordre de la répartition (stabilité de Array#sort).
  return bruts.sort(
    (a, b) =>
      (a.horodatage < b.horodatage ? -1 : a.horodatage > b.horodatage ? 1 : 0) ||
      (a.source === b.source ? 0 : a.source === 'operation' ? -1 : 1) ||
      (a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0),
  );
}

/**
 * Journal chronologique de tous les mouvements comptés, avec la balance cumulée de l'opérateur
 * et la balance globale après chaque mouvement (D-05.8).
 */
export function journalBalance(
  operations: readonly OperationCalcul[],
  depots: readonly DepotCalcul[],
  parametres: ParametresCalcul,
): Mouvement[] {
  const balances = recordOperateursVide();
  let globale = 0;
  return mouvementsBruts(operations, depots, parametres).map((m) => {
    balances[m.operateur] += m.variationCentimes;
    globale += m.variationCentimes;
    return { ...m, balanceApresCentimes: balances[m.operateur], balanceGlobaleApresCentimes: globale };
  });
}

function jourRetenu(jour: Jour, options: OptionsBalances): boolean {
  if (options.jusquAuJour !== undefined && jour > options.jusquAuJour) return false;
  if (options.avantLeJour !== undefined && jour >= options.avantLeJour) return false;
  return true;
}

/** Balances par opérateur et globale, éventuellement arrêtées à un jour. */
export function calculerBalances(
  operations: readonly OperationCalcul[],
  depots: readonly DepotCalcul[],
  parametres: ParametresCalcul,
  options: OptionsBalances = {},
): BalancesCentimes {
  const parOperateur = recordOperateursVide();
  for (const op of operations) {
    if (jourRetenu(op.jour, options)) parOperateur[op.operateur] += variationOperation(op, parametres);
  }
  for (const depot of depots) {
    if (!jourRetenu(depot.jour, options)) continue;
    for (const v of variationsDepot(depot, parametres)) parOperateur[v.operateur] += v.variationCentimes;
  }
  return { parOperateurCentimes: parOperateur, globaleCentimes: sommeCentimes(Object.values(parOperateur)) };
}

/** Balances à partir d'un journal déjà calculé (dernier mouvement de chaque opérateur ≤ jour). */
export function balancesDepuisJournal(journal: readonly Mouvement[], options: OptionsBalances = {}): BalancesCentimes {
  const parOperateur = recordOperateursVide();
  for (const m of journal) {
    if (jourRetenu(m.jour, options)) parOperateur[m.operateur] += m.variationCentimes;
  }
  return { parOperateurCentimes: parOperateur, globaleCentimes: sommeCentimes(Object.values(parOperateur)) };
}

export interface IndexBalancesParJour {
  /** Balances à la fin du jour (mouvements ≤ jour). */
  finDeJour(jour: Jour): BalancesCentimes;
  /** Balances d'ouverture du jour (mouvements < jour). */
  ouverture(jour: Jour): BalancesCentimes;
}

/**
 * Pré-calcule les balances cumulées par jour pour des requêtes répétées en O(log n)
 * (écarts de toutes les journées, graphiques…).
 */
export function indexBalancesParJour(
  operations: readonly OperationCalcul[],
  depots: readonly DepotCalcul[],
  parametres: ParametresCalcul,
): IndexBalancesParJour {
  const variationsParJour = new Map<Jour, Record<Operateur, number>>();
  const ajouter = (jour: Jour, operateur: Operateur, variation: number) => {
    let v = variationsParJour.get(jour);
    if (!v) {
      v = recordOperateursVide();
      variationsParJour.set(jour, v);
    }
    v[operateur] += variation;
  };
  for (const op of operations) {
    const v = variationOperation(op, parametres);
    if (v !== 0) ajouter(op.jour, op.operateur, v);
  }
  for (const depot of depots) {
    for (const v of variationsDepot(depot, parametres)) ajouter(depot.jour, v.operateur, v.variationCentimes);
  }
  const jours = [...variationsParJour.keys()].sort();
  const cumuls: Record<Operateur, number>[] = [];
  const courant = recordOperateursVide();
  for (const jour of jours) {
    const v = variationsParJour.get(jour)!;
    for (const op of OPERATEURS) courant[op] += v[op];
    cumuls.push({ ...courant });
  }
  /** Index du dernier jour ≤ (ou < si strict) au jour demandé, −1 si aucun. */
  const chercher = (jour: Jour, strict: boolean): number => {
    let bas = 0;
    let haut = jours.length - 1;
    let trouve = -1;
    while (bas <= haut) {
      const milieu = (bas + haut) >> 1;
      const j = jours[milieu]!;
      if (strict ? j < jour : j <= jour) {
        trouve = milieu;
        bas = milieu + 1;
      } else {
        haut = milieu - 1;
      }
    }
    return trouve;
  };
  const versBalances = (i: number): BalancesCentimes => {
    const parOperateurCentimes = i < 0 ? recordOperateursVide() : { ...cumuls[i]! };
    return { parOperateurCentimes, globaleCentimes: sommeCentimes(Object.values(parOperateurCentimes)) };
  };
  return {
    finDeJour: (jour) => versBalances(chercher(jour, false)),
    ouverture: (jour) => versBalances(chercher(jour, true)),
  };
}

// ─── Agrégation pour les graphiques ─────────────────────────────────────────

export type Granularite = 'jour' | 'semaine' | 'mois';

export interface PointPeriode {
  /** `YYYY-MM-DD` (jour, lundi de la semaine) ou `YYYY-MM` (mois). */
  cle: string;
  debut: Jour;
  fin: Jour;
  variationParOperateurCentimes: Record<Operateur, number>;
  variationGlobaleCentimes: number;
  balanceFinParOperateurCentimes: Record<Operateur, number>;
  balanceFinGlobaleCentimes: number;
  nombreMouvements: number;
}

export interface OptionsAgregation {
  /** Insère les périodes sans mouvement (balance reportée). */
  remplirTrous?: boolean;
  /** Bornes (jours inclus) ; les mouvements antérieurs servent au report de balance. */
  debut?: Jour;
  fin?: Jour;
}

function bornesPeriode(jour: Jour, granularite: Granularite): { cle: string; debut: Jour; fin: Jour } {
  switch (granularite) {
    case 'jour':
      return { cle: jour, debut: jour, fin: jour };
    case 'semaine': {
      const debut = debutSemaine(jour);
      return { cle: debut, debut, fin: finSemaine(jour) };
    }
    case 'mois':
      return { cle: cleMois(jour), debut: debutMois(jour), fin: finMois(jour) };
  }
}

function periodeSuivante(debut: Jour, granularite: Granularite): Jour {
  switch (granularite) {
    case 'jour':
      return decalerJour(debut, 1);
    case 'semaine':
      return decalerJour(debut, 7);
    case 'mois':
      return decalerMois(debut, 1);
  }
}

/** Agrège un journal par jour, semaine (lundi) ou mois, avec balance de fin de période. */
export function agregerParPeriode(
  journal: readonly Mouvement[],
  granularite: Granularite,
  options: OptionsAgregation = {},
): PointPeriode[] {
  const { debut, fin, remplirTrous = false } = options;
  const report = recordOperateursVide();
  let reportGlobal = 0;
  const points = new Map<string, PointPeriode>();

  for (const m of journal) {
    if (debut !== undefined && m.jour < debut) {
      report[m.operateur] = m.balanceApresCentimes;
      reportGlobal = m.balanceGlobaleApresCentimes;
      continue;
    }
    if (fin !== undefined && m.jour > fin) break;
    const bornes = bornesPeriode(m.jour, granularite);
    let point = points.get(bornes.cle);
    if (!point) {
      point = {
        ...bornes,
        variationParOperateurCentimes: recordOperateursVide(),
        variationGlobaleCentimes: 0,
        balanceFinParOperateurCentimes: { ...report },
        balanceFinGlobaleCentimes: reportGlobal,
        nombreMouvements: 0,
      };
      points.set(bornes.cle, point);
    }
    point.variationParOperateurCentimes[m.operateur] += m.variationCentimes;
    point.variationGlobaleCentimes += m.variationCentimes;
    point.balanceFinParOperateurCentimes[m.operateur] = m.balanceApresCentimes;
    point.balanceFinGlobaleCentimes = m.balanceGlobaleApresCentimes;
    point.nombreMouvements += 1;
    report[m.operateur] = m.balanceApresCentimes;
    reportGlobal = m.balanceGlobaleApresCentimes;
  }

  const tries = [...points.values()].sort((a, b) => (a.cle < b.cle ? -1 : a.cle > b.cle ? 1 : 0));
  if (!remplirTrous) return tries;

  const premierJour = debut ?? tries[0]?.debut;
  const dernierJour = fin ?? tries.at(-1)?.fin;
  if (premierJour === undefined || dernierJour === undefined) return tries;

  // Report initial = balance avant la première période affichée.
  const initial = recordOperateursVide();
  let initialGlobal = 0;
  if (debut !== undefined) {
    for (const m of journal) {
      if (m.jour >= debut) break;
      initial[m.operateur] = m.balanceApresCentimes;
      initialGlobal = m.balanceGlobaleApresCentimes;
    }
  }
  const resultat: PointPeriode[] = [];
  let courant = { ...initial };
  let courantGlobal = initialGlobal;
  const borneFin = bornesPeriode(dernierJour, granularite).debut;
  for (let d = bornesPeriode(premierJour, granularite).debut; d <= borneFin; d = periodeSuivante(d, granularite)) {
    const bornes = bornesPeriode(d, granularite);
    const existant = points.get(bornes.cle);
    if (existant) {
      resultat.push(existant);
      courant = { ...existant.balanceFinParOperateurCentimes };
      courantGlobal = existant.balanceFinGlobaleCentimes;
    } else {
      resultat.push({
        ...bornes,
        variationParOperateurCentimes: recordOperateursVide(),
        variationGlobaleCentimes: 0,
        balanceFinParOperateurCentimes: { ...courant },
        balanceFinGlobaleCentimes: courantGlobal,
        nombreMouvements: 0,
      });
    }
  }
  return resultat;
}

