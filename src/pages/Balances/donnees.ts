/**
 * Chargement unique des données utiles à l'écran Balances (opérations, dépôts, paramètres) puis
 * calculs mémoïsés : journal, balances courantes. Les opérations et dépôts viennent des données
 * de calcul partagées (`cacheCalcul.ts`) : déjà en mémoire si un autre écran les a lues.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import { calculerBalances, journalBalance, type BalancesCentimes, type Mouvement } from '@/domaine/calculs/balances';
import type { Depot, Operation, Parametres } from '@/domaine/types';
import { depotsPourCalcul, operationsPourCalcul } from '@/donnees/cacheCalcul';
import { lireParametres } from '@/donnees/parametres';
import { construireLignesHistorique, type LigneHistorique } from './historique';

export interface DonneesBalances {
  operations: readonly Operation[];
  depots: readonly Depot[];
  parametres: Parametres;
  journal: Mouvement[];
  lignes: LigneHistorique[];
  balances: BalancesCentimes;
}

export function useDonneesBalances(): DonneesBalances | undefined {
  const brut = useLiveQuery(async () => {
    const [operations, depots, parametres] = await Promise.all([operationsPourCalcul(), depotsPourCalcul(), lireParametres()]);
    return { operations, depots, parametres };
  }, []);
  return useMemo(() => {
    if (!brut) return undefined;
    const { operations, depots, parametres } = brut;
    const journal = journalBalance(operations, depots, parametres);
    return {
      ...brut,
      journal,
      lignes: construireLignesHistorique(journal, operations, depots, parametres),
      balances: calculerBalances(operations, depots, parametres),
    };
  }, [brut]);
}
