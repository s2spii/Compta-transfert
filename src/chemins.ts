/**
 * Chemins de l'application (source unique pour les liens et `navigate()`).
 * Les routes correspondantes sont déclarées dans `src/routes.tsx`.
 */
import type { Jour } from '@/domaine/dates';

export const chemins = {
  accueil: '/',
  operations: '/operations',
  nouvelleOperation: '/operations/nouvelle',
  operation: (id: string) => `/operations/${encodeURIComponent(id)}`,
  journee: (jour?: Jour) => (jour ? `/journee/${jour}` : '/journee'),
  balances: '/balances',
  depots: '/depots',
  nouveauDepot: '/depots/nouveau',
  depot: (id: string) => `/depots/${encodeURIComponent(id)}`,
  imports: '/imports',
  profilsImport: '/imports/profils',
  recherche: '/recherche',
  audit: '/audit',
  corbeille: '/corbeille',
  parametres: '/parametres',
} as const;
