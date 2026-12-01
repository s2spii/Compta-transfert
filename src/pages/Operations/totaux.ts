/**
 * Totaux d'une sélection d'opérations (sur TOUTE la sélection, pas seulement la page affichée).
 * Seules les opérations comptées (validées, non supprimées, devise gérée) entrent dans les montants.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { estOperationComptee, variationOperation } from '@/domaine/calculs/balances';
import { listerOperations, type FiltresOperations } from '@/donnees/operations';
import { lireParametres } from '@/donnees/parametres';

export interface TotauxOperations {
  nombre: number;
  nombreComptees: number;
  envoisCentimes: number;
  receptionsCentimes: number;
  impactNetCentimes: number;
}

export function useTotauxOperations(filtres: FiltresOperations): TotauxOperations | undefined {
  const cle = JSON.stringify(filtres);
  return useLiveQuery(async () => {
    const [page, parametres] = await Promise.all([listerOperations(filtres, { limite: Number.MAX_SAFE_INTEGER }), lireParametres()]);
    const totaux: TotauxOperations = { nombre: page.total, nombreComptees: 0, envoisCentimes: 0, receptionsCentimes: 0, impactNetCentimes: 0 };
    for (const op of page.elements) {
      if (!estOperationComptee(op, parametres)) continue;
      totaux.nombreComptees += 1;
      if (op.type === 'ENVOI') totaux.envoisCentimes += op.montantCentimes;
      else totaux.receptionsCentimes += op.montantCentimes;
      totaux.impactNetCentimes += variationOperation(op, parametres);
    }
    return totaux;
  }, [cle]);
}
