/**
 * Point d'extension du verrouillage par code PIN (D-12).
 *
 * Lot 1 : rend simplement ses enfants. L'agent « pwa-securite-sauvegarde » (lot 2) l'implémente
 * (écran de saisie du PIN, verrouillage après inactivité, temporisation après échecs) sans
 * modifier `main.tsx`, qui le monte déjà autour de toute l'application.
 */
import type { ReactNode } from 'react';

export function GardeVerrouillage({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
