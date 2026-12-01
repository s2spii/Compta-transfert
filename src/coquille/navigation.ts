/**
 * Entrées de navigation (barre latérale PC, barre basse et menu « Plus » mobile).
 */
import type { ComponentType } from 'react';
import { chemins } from '@/chemins';
import {
  IconeAccueil,
  IconeAudit,
  IconeBalance,
  IconeCorbeille,
  IconeDepot,
  IconeImport,
  IconeJournee,
  IconeOperations,
  IconeParametres,
  IconeRecherche,
  type ProprietesIcone,
} from '@/ui/icones';

export interface EntreeNavigation {
  vers: string;
  libelle: string;
  icone: ComponentType<ProprietesIcone>;
  /** Correspondance exacte du chemin (pour l'accueil). */
  exact?: boolean;
}

export const NAVIGATION_PRINCIPALE: readonly EntreeNavigation[] = [
  { vers: chemins.accueil, libelle: 'Accueil', icone: IconeAccueil, exact: true },
  { vers: chemins.journee(), libelle: 'Journée', icone: IconeJournee },
  { vers: chemins.operations, libelle: 'Opérations', icone: IconeOperations },
  { vers: chemins.balances, libelle: 'Balances', icone: IconeBalance },
  { vers: chemins.depots, libelle: 'Dépôts', icone: IconeDepot },
  { vers: chemins.imports, libelle: 'Imports', icone: IconeImport },
  { vers: chemins.recherche, libelle: 'Recherche', icone: IconeRecherche },
];

export const NAVIGATION_SECONDAIRE: readonly EntreeNavigation[] = [
  { vers: chemins.audit, libelle: 'Journal d’audit', icone: IconeAudit },
  { vers: chemins.corbeille, libelle: 'Corbeille', icone: IconeCorbeille },
  { vers: chemins.parametres, libelle: 'Paramètres', icone: IconeParametres },
];

/** Barre basse mobile : Accueil, Journée, [+ Saisie], Balances, Plus. */
export const NAVIGATION_BASSE: readonly EntreeNavigation[] = NAVIGATION_PRINCIPALE.filter((e) =>
  [chemins.accueil, chemins.journee(), chemins.balances].includes(e.vers),
);

/** Contenu du menu « Plus » mobile. */
export const NAVIGATION_PLUS: readonly EntreeNavigation[] = [
  ...NAVIGATION_PRINCIPALE.filter((e) => !NAVIGATION_BASSE.includes(e)),
  ...NAVIGATION_SECONDAIRE,
];
