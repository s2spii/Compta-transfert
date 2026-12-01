/**
 * Hooks React réactifs (Dexie `useLiveQuery`) : toute écriture en base rafraîchit
 * automatiquement les composants abonnés, y compris depuis un autre onglet.
 *
 * Convention de retour : `undefined` pendant le chargement initial. Pour les hooks par
 * identifiant, `null` signifie « introuvable ».
 *
 * Les objets de filtres peuvent être recréés à chaque rendu : ils sont comparés par valeur.
 *
 * Les hooks de calcul (balances, journal, récapitulatif, comparaisons, alertes) lisent l'historique
 * complet via `cacheCalcul.ts` : une seule lecture partagée, réutilisée tant que rien ne change.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { detecterAlertes, type Alerte } from '@/domaine/alertes';
import {
  calculerBalances,
  journalBalance,
  type BalancesCentimes,
  type Mouvement,
} from '@/domaine/calculs/balances';
import {
  comparerDepotsAttendus,
  comparerJournees,
  recapJournee,
  type ComparaisonDepotsAttendus,
  type ComparaisonsJournee,
  type RecapJournee,
} from '@/domaine/calculs/journee';
import type { Jour, Periode } from '@/domaine/dates';
import type {
  AuditEntree,
  Depot,
  ImportLot,
  Journee,
  Operateur,
  Operation,
  Parametres,
  PieceJointe,
  ProfilImport,
} from '@/domaine/types';
import { listerAudit, type FiltresAudit } from './audit';
import { depotsPourCalcul, journeesPourCalcul, lotsPourCalcul, operationsPourCalcul } from './cacheCalcul';
import type { CompteDemo } from './demo';
import { db } from './db';
import { listerDepots, type FiltresDepots } from './depots';
import { listerLots } from './importLots';
import { listerJournees, obtenirJournee } from './journees';
import { listerOperations, listerOperationsDuJour, type FiltresOperations, type PaginationOperations } from './operations';
import type { PageResultat, Pagination } from './pagination';
import { lireParametres } from './parametres';
import { listerProfils } from './profilsImport';

/** Clé de dépendance stable pour un objet de filtres. */
function cle(valeur: unknown): string {
  return JSON.stringify(valeur ?? null);
}

export function useParametres(): Parametres | undefined {
  return useLiveQuery(() => lireParametres(), []);
}

export function useOperations(
  filtres: FiltresOperations = {},
  pagination: PaginationOperations = {},
): PageResultat<Operation> | undefined {
  const k = cle([filtres, pagination]);
  return useLiveQuery(() => listerOperations(filtres, pagination), [k]);
}

export function useOperation(id: string | undefined): Operation | null | undefined {
  return useLiveQuery(async () => (id ? ((await db.operations.get(id)) ?? null) : null), [id]);
}

/** Opérations non supprimées du jour (tous statuts), ordre chronologique. */
export function useOperationsDuJour(jour: Jour): Operation[] | undefined {
  return useLiveQuery(() => listerOperationsDuJour(jour), [jour]);
}

export function useDepots(
  filtres: FiltresDepots = {},
  pagination: Pagination & { croissant?: boolean } = {},
): PageResultat<Depot> | undefined {
  const k = cle([filtres, pagination]);
  return useLiveQuery(() => listerDepots(filtres, pagination), [k]);
}

export function useDepot(id: string | undefined): Depot | null | undefined {
  return useLiveQuery(async () => (id ? ((await db.depots.get(id)) ?? null) : null), [id]);
}

export function usePieceJointe(id: string | undefined): PieceJointe | null | undefined {
  return useLiveQuery(async () => (id ? ((await db.piecesJointes.get(id)) ?? null) : null), [id]);
}

/** Journée enregistrée ou journée ouverte virtuelle. */
export function useJournee(jour: Jour): Journee | undefined {
  return useLiveQuery(() => obtenirJournee(jour), [jour]);
}

export function useJournees(periode?: Partial<Periode>): Journee[] | undefined {
  const k = cle(periode);
  return useLiveQuery(() => listerJournees(periode), [k]);
}

/** Balances courantes par opérateur et globale (D-05). */
export function useBalancesCourantes(): BalancesCentimes | undefined {
  return useLiveQuery(async () => {
    const [operations, depots, parametres] = await Promise.all([operationsPourCalcul(), depotsPourCalcul(), lireParametres()]);
    return calculerBalances(operations, depots, parametres);
  }, []);
}

export interface FiltresJournal {
  debut?: Jour | undefined;
  fin?: Jour | undefined;
  operateurs?: readonly Operateur[] | undefined;
}

/**
 * Journal de balance (D-05.8). Calculé sur TOUT l'historique puis filtré : les balances
 * cumulées affichées restent exactes quelle que soit la période choisie.
 */
export function useJournalBalance(filtres: FiltresJournal = {}): Mouvement[] | undefined {
  const k = cle(filtres);
  return useLiveQuery(async () => {
    const [operations, depots, parametres] = await Promise.all([operationsPourCalcul(), depotsPourCalcul(), lireParametres()]);
    const operateurs = filtres.operateurs?.length ? new Set(filtres.operateurs) : null;
    return journalBalance(operations, depots, parametres).filter(
      (m) =>
        (filtres.debut === undefined || m.jour >= filtres.debut) &&
        (filtres.fin === undefined || m.jour <= filtres.fin) &&
        (operateurs === null || operateurs.has(m.operateur)),
    );
  }, [k]);
}

/** Récapitulatif complet d'une journée (ouverture, envois, réceptions, dépôts, clôture, écarts). */
export function useRecapJournee(jour: Jour): RecapJournee | undefined {
  return useLiveQuery(async () => {
    const [operations, depots, journee, parametres] = await Promise.all([
      operationsPourCalcul(),
      depotsPourCalcul(),
      db.journees.get(jour),
      lireParametres(),
    ]);
    return recapJournee(jour, operations, depots, journee, parametres);
  }, [jour]);
}

/** Comparaisons J-1, J-7 (S-1) et M-1 d'une journée. */
export function useComparaisonsJournee(jour: Jour): ComparaisonsJournee | undefined {
  return useLiveQuery(async () => {
    const [operations, depots, journees, parametres] = await Promise.all([
      operationsPourCalcul(),
      depotsPourCalcul(),
      journeesPourCalcul(),
      lireParametres(),
    ]);
    return comparerJournees(jour, operations, depots, journees, parametres);
  }, [jour]);
}

/** Dépôts effectués vs mouvements nets attendus sur une période. */
export function useComparaisonDepots(periode: Periode): ComparaisonDepotsAttendus | undefined {
  return useLiveQuery(async () => {
    const [operations, depots, parametres] = await Promise.all([operationsPourCalcul(), depotsPourCalcul(), lireParametres()]);
    return comparerDepotsAttendus(periode, operations, depots, parametres);
  }, [periode.debut, periode.fin]);
}

/** Toutes les alertes (D-07), triées par gravité. */
export function useAlertes(): Alerte[] | undefined {
  return useLiveQuery(async () => {
    const [operations, depots, journees, lotsImport, parametres] = await Promise.all([
      operationsPourCalcul(),
      depotsPourCalcul(),
      journeesPourCalcul(),
      lotsPourCalcul(),
      lireParametres(),
    ]);
    return detecterAlertes({ maintenant: new Date(), parametres, operations, depots, journees, lotsImport });
  }, []);
}

export function useAudit(filtres: FiltresAudit = {}, pagination: Pagination = {}): PageResultat<AuditEntree> | undefined {
  const k = cle([filtres, pagination]);
  return useLiveQuery(() => listerAudit(filtres, pagination), [k]);
}

export interface ContenuCorbeille {
  operations: Operation[];
  depots: Depot[];
}

/** Éléments supprimés logiquement, du plus récemment supprimé au plus ancien. */
export function useCorbeille(): ContenuCorbeille | undefined {
  return useLiveQuery(async () => {
    const [operations, depots] = await Promise.all([
      db.operations.where('supprimeLe').above('').toArray(),
      db.depots.where('supprimeLe').above('').toArray(),
    ]);
    const parSuppression = <T extends { supprimeLe: string | null }>(a: T, b: T) =>
      (b.supprimeLe ?? '').localeCompare(a.supprimeLe ?? '');
    return { operations: operations.sort(parSuppression), depots: depots.sort(parSuppression) };
  }, []);
}

export function useLotsImport(): ImportLot[] | undefined {
  return useLiveQuery(() => listerLots(), []);
}

export function useLotImport(id: string | undefined): ImportLot | null | undefined {
  return useLiveQuery(async () => (id ? ((await db.importLots.get(id)) ?? null) : null), [id]);
}

export function useProfilsImport(): ProfilImport[] | undefined {
  return useLiveQuery(() => listerProfils(), []);
}

/** Nombre total d'opérations (y compris corbeille) : sert à proposer la démo sur base vide. */
export function useNombreOperations(): number | undefined {
  return useLiveQuery(() => db.operations.count(), []);
}

export interface EtatDemo {
  /** Aucune opération, aucun dépôt, aucune journée, aucun lot : la démonstration peut être chargée. */
  baseVide: boolean;
  /** Enregistrements marqués `demo` (D-19), corbeille comprise. */
  demo: CompteDemo;
}

/** État des données de démonstration (revue #14), à partir des données de calcul partagées. */
export function useEtatDemo(): EtatDemo | undefined {
  return useLiveQuery(async () => {
    const [operations, depots, journees, lots] = await Promise.all([operationsPourCalcul(), depotsPourCalcul(), journeesPourCalcul(), lotsPourCalcul()]);
    return {
      baseVide: operations.length + depots.length + journees.length + lots.length === 0,
      demo: {
        operations: operations.filter((o) => o.demo === true).length,
        depots: depots.filter((d) => d.demo === true).length,
        journees: journees.filter((j) => j.demo === true).length,
      },
    };
  }, []);
}
