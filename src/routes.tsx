/**
 * Déclaration UNIQUE des routes. Chaque page est chargée à la demande (`lazy`) depuis
 * `src/pages/<Nom>/…` qui doit exporter son composant par défaut.
 *
 * Les agents du lot 2 n'ont pas à modifier ce fichier : ils remplacent le contenu des fichiers
 * de page existants (mêmes noms, export par défaut).
 */
import type { ComponentType } from 'react';
import type { RouteObject } from 'react-router';
import { Coquille } from './coquille/Coquille';
import { ChargementInitial, ErreurRoute } from './coquille/ErreurRoute';
import PageIntrouvable from './pages/Introuvable';

type ModulePage = { default: ComponentType };

/** Adapte un module de page (export par défaut) au format `lazy` de react-router. */
function page(charger: () => Promise<ModulePage>) {
  return async () => ({ Component: (await charger()).default });
}

export const routes: RouteObject[] = [
  {
    path: '/',
    Component: Coquille,
    ErrorBoundary: ErreurRoute,
    HydrateFallback: ChargementInitial,
    children: [
      {
        ErrorBoundary: ErreurRoute,
        children: [
          { index: true, lazy: page(() => import('./pages/TableauDeBord')) },
          { path: 'operations', lazy: page(() => import('./pages/Operations')) },
          { path: 'operations/nouvelle', lazy: page(() => import('./pages/Operations/Nouvelle')) },
          { path: 'operations/:id', lazy: page(() => import('./pages/Operations/Detail')) },
          { path: 'journee', lazy: page(() => import('./pages/Journee')) },
          { path: 'journee/:jour', lazy: page(() => import('./pages/Journee')) },
          { path: 'balances', lazy: page(() => import('./pages/Balances')) },
          { path: 'depots', lazy: page(() => import('./pages/Depots')) },
          { path: 'depots/nouveau', lazy: page(() => import('./pages/Depots/Nouveau')) },
          { path: 'depots/:id', lazy: page(() => import('./pages/Depots/Detail')) },
          { path: 'imports', lazy: page(() => import('./pages/Imports')) },
          { path: 'imports/profils', lazy: page(() => import('./pages/Imports/Profils')) },
          { path: 'recherche', lazy: page(() => import('./pages/Recherche')) },
          { path: 'audit', lazy: page(() => import('./pages/Audit')) },
          { path: 'corbeille', lazy: page(() => import('./pages/Corbeille')) },
          { path: 'parametres', lazy: page(() => import('./pages/Parametres')) },
          { path: '*', Component: PageIntrouvable },
        ],
      },
    ],
  },
];
