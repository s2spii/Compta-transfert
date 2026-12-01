/**
 * Bouton « Verrouiller maintenant », à placer dans la coquille ou une page. Ne s'affiche que
 * si un code PIN est défini.
 */
import { Bouton, type ProprietesBouton } from '@/ui/Bouton';
import { useVerrouillage } from './contexte';
import { IconeCadenas } from './icones';

export function BoutonVerrouiller({ children = 'Verrouiller maintenant', variante = 'secondaire', ...props }: Omit<ProprietesBouton, 'onClick'>) {
  const { disponible, verrouiller } = useVerrouillage();
  if (!disponible) return null;
  return (
    <Bouton variante={variante} icone={<IconeCadenas />} onClick={verrouiller} {...props}>
      {children}
    </Bouton>
  );
}
