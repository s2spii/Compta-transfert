/**
 * Affichage d'un montant : police à chiffres tabulaires, signe explicite, couleur pour les
 * montants négatifs (jamais la couleur seule : le signe « - » est toujours affiché).
 */
import { clsx } from 'clsx';
import { formaterMontant } from '@/domaine/montants';

export interface ProprietesMontantAffiche {
  centimes: number;
  devise?: string;
  /** `toujours` affiche « + » devant les montants positifs (variations). */
  signe?: 'auto' | 'toujours';
  taille?: 'normal' | 'lg' | 'xl';
  /** `auto` : rouge si négatif ; `neutre` : couleur du texte ; `bic` : bleu (montants vedettes). */
  ton?: 'auto' | 'neutre' | 'bic';
  className?: string;
}

const TAILLES = {
  normal: 'text-montant',
  lg: 'text-montant-lg font-bold',
  xl: 'text-montant-xl font-bold',
} as const;

export function MontantAffiche({ centimes, devise = 'EUR', signe = 'auto', taille = 'normal', ton = 'auto', className }: ProprietesMontantAffiche) {
  const negatif = centimes < 0;
  return (
    <span
      className={clsx(
        'chiffres whitespace-nowrap',
        TAILLES[taille],
        ton === 'bic' && !negatif && 'text-bic',
        ton !== 'neutre' && negatif && 'text-negatif',
        className,
      )}
    >
      {formaterMontant(centimes, devise, { signe })}
    </span>
  );
}
