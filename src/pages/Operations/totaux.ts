/**
 * Totaux d'une sélection d'opérations (sur TOUTE la sélection, pas seulement la page affichée).
 * Seules les opérations comptées (validées, non supprimées, devise gérée) entrent dans les montants.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { estOperationComptee, variationOperation } from '@/domaine/calculs/balances';
import { operationsPourCalcul } from '@/donnees/cacheCalcul';
import { predicatOperations, type FiltresOperations } from '@/donnees/operations';
import { lireParametres } from '@/donnees/parametres';

export interface TotauxOperations {
  nombre: number;
  nombreComptees: number;
  envoisCentimes: number;
  receptionsCentimes: number;
  impactNetCentimes: number;
}

/**
 * `actif` : tant qu'il est faux, rien n'est lu (résultat `undefined`). La page l'active une fois la
 * liste affichée : la lecture de tout l'historique ne retarde pas l'affichage de la page de résultats
 * (IndexedDB traite les lectures l'une après l'autre).
 */
export function useTotauxOperations(filtres: FiltresOperations, actif = true): TotauxOperations | undefined {
  const cle = JSON.stringify(filtres);
  return useLiveQuery(async () => {
    if (!actif) return undefined;
    // Toute la sélection, filtrée en mémoire sur les données de calcul partagées (lues une fois).
    const [operations, parametres] = await Promise.all([operationsPourCalcul(), lireParametres()]);
    const selection = operations.filter(predicatOperations(filtres));
    const totaux: TotauxOperations = { nombre: selection.length, nombreComptees: 0, envoisCentimes: 0, receptionsCentimes: 0, impactNetCentimes: 0 };
    for (const op of selection) {
      if (!estOperationComptee(op, parametres)) continue;
      totaux.nombreComptees += 1;
      if (op.type === 'ENVOI') totaux.envoisCentimes += op.montantCentimes;
      else totaux.receptionsCentimes += op.montantCentimes;
      totaux.impactNetCentimes += variationOperation(op, parametres);
    }
    return totaux;
  }, [cle, actif]);
}
