/**
 * Séries du graphique d'évolution : une par opérateur + la balance globale.
 * Couleurs de la charte (variables CSS : mode sombre automatique). Le trait (plein / tirets /
 * pointillés) double la couleur pour ne pas dépendre de la seule teinte.
 */
import { COULEURS_OPERATEUR, LIBELLES_OPERATEUR } from '@/domaine/operateurs';
import type { Operateur } from '@/domaine/types';

export type CleSerie = Operateur | 'global';

export interface SerieBalance {
  cle: CleSerie;
  libelle: string;
  couleur: string;
  tirets: string | undefined;
  epaisseur: number;
}

export const SERIES_BALANCE: readonly SerieBalance[] = [
  { cle: 'WU', libelle: LIBELLES_OPERATEUR.WU, couleur: COULEURS_OPERATEUR.WU.css, tirets: undefined, epaisseur: 2 },
  { cle: 'RIA', libelle: LIBELLES_OPERATEUR.RIA, couleur: COULEURS_OPERATEUR.RIA.css, tirets: '7 4', epaisseur: 2 },
  { cle: 'MG', libelle: LIBELLES_OPERATEUR.MG, couleur: COULEURS_OPERATEUR.MG.css, tirets: '2 4', epaisseur: 2 },
  { cle: 'global', libelle: 'Total', couleur: 'var(--color-encre)', tirets: undefined, epaisseur: 3 },
];

export interface PointGraphique {
  cle: string;
  libelle: string;
  /** Balances de fin de période, en centimes. */
  WU: number;
  RIA: number;
  MG: number;
  global: number;
}
