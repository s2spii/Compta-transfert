/**
 * Squelette temporaire des pages (lot 1). Chaque page sera remplacée par son agent du lot 2.
 */
import { EtatVide } from '@/ui/Etats';
import { EnTetePage } from '@/ui/Navigation';

export function PageEnConstruction({ titre, description }: { titre: string; description?: string }) {
  return (
    <>
      <EnTetePage titre={titre} {...(description ? { description } : {})} />
      <EtatVide titre="En cours de construction" message="Cet écran sera disponible dans une prochaine version." />
    </>
  );
}
