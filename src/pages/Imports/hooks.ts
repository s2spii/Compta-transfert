/**
 * Hooks propres aux écrans d'import.
 */
import { useMemo } from 'react';
import type { ProfilImport } from '@/domaine/types';
import { useProfilsImport } from '@/donnees/hooks';
import { fusionnerProfils } from '@/import-csv/profils/registre';

/** Profils prédéfinis (livrés) puis profils de l'utilisateur ; `undefined` pendant le chargement. */
export function useProfilsDisponibles(): ProfilImport[] | undefined {
  const utilisateur = useProfilsImport();
  return useMemo(() => (utilisateur ? fusionnerProfils(utilisateur) : undefined), [utilisateur]);
}
