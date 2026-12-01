/**
 * Types de pagination communs aux listes (opérations, dépôts, audit).
 */

export interface Pagination {
  /** Nombre d'éléments à sauter (défaut 0). */
  offset?: number;
  /** Taille de page (défaut 50). */
  limite?: number;
}

export interface PageResultat<T> {
  elements: T[];
  /** Nombre total d'éléments correspondant aux filtres (toutes pages confondues). */
  total: number;
  offset: number;
  limite: number;
}

export const LIMITE_PAR_DEFAUT = 50;
