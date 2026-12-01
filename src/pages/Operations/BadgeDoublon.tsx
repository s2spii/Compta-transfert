/**
 * Badge « Doublon possible de … » (D-17) : une opération marquée `doublonPotentielDe` à l'import
 * (ou à la validation d'un lot) renvoie vers l'opération qu'elle répète peut-être.
 */
import { Link } from 'react-router';
import { chemins } from '@/chemins';
import { formaterDateHeure } from '@/domaine/dates';
import { useOperation } from '@/donnees/hooks';
import { IconeAlerte } from '@/ui/icones';

const CLASSES = 'inline-flex items-center gap-1 rounded-full bg-attention-fond px-2 text-sm font-semibold text-attention';

/** `lien = false` dans un élément déjà cliquable (ligne mobile entièrement en lien). */
export function BadgeDoublon({ id, lien = true }: { id: string; lien?: boolean }) {
  const original = useOperation(id);
  const libelle =
    original === undefined
      ? 'Doublon possible'
      : original === null
        ? 'Doublon possible d’une opération supprimée définitivement'
        : `Doublon possible de l’opération du ${formaterDateHeure(original.dateHeure)}`;
  if (!lien || !original) {
    return (
      <span className={CLASSES}>
        <IconeAlerte aria-hidden="true" taille={14} />
        {libelle}
      </span>
    );
  }
  return (
    <Link to={chemins.operation(id)} className={`${CLASSES} min-h-6 hover:underline`}>
      <IconeAlerte aria-hidden="true" taille={14} />
      {libelle}
    </Link>
  );
}
