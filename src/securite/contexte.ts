/**
 * Contexte du verrouillage, fourni par `GardeVerrouillage` : la coquille peut afficher un
 * bouton « Verrouiller maintenant » (voir `BoutonVerrouiller`).
 */
import { createContext, useContext } from 'react';

export interface ApiVerrouillage {
  /** Un code PIN est défini et le verrouillage est activé. */
  disponible: boolean;
  /** L'écran de verrouillage est affiché. */
  verrouille: boolean;
  /** Verrouille immédiatement (sans effet si aucun PIN n'est défini). */
  verrouiller: () => void;
}

export const ContexteVerrouillage = createContext<ApiVerrouillage>({
  disponible: false,
  verrouille: false,
  verrouiller: () => undefined,
});

/** Accès au verrouillage depuis n'importe quel composant sous `GardeVerrouillage`. */
export function useVerrouillage(): ApiVerrouillage {
  return useContext(ContexteVerrouillage);
}
