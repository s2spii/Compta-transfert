/**
 * Affichage d'un écart de rapprochement : couleur + icône + texte (jamais la couleur seule).
 */
import { clsx } from 'clsx';
import { formaterMontant } from '@/domaine/montants';
import { IconeAlerte, IconeInfo, IconeValide } from '@/ui/icones';
import type { EvaluationEcart } from './ecart';

export function IndicateurEcart({ ecartCentimes, niveau, className }: EvaluationEcart & { className?: string }) {
  if (ecartCentimes === null || niveau === null) {
    return <span className={clsx('text-encre-douce', className)}>Non saisie</span>;
  }
  const montant = formaterMontant(ecartCentimes, 'EUR', { signe: 'toujours' });
  const Icone = niveau === 'aucun' ? IconeValide : niveau === 'tolere' ? IconeInfo : IconeAlerte;
  const texte =
    niveau === 'aucun' ? 'Aucun écart' : niveau === 'tolere' ? `Écart toléré : ${montant}` : `Écart à vérifier : ${montant}`;
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 font-semibold',
        niveau === 'aucun' && 'text-succes',
        niveau === 'tolere' && 'text-attention',
        niveau === 'alerte' && 'text-critique',
        className,
      )}
    >
      <Icone taille={18} />
      <span className="chiffres">{texte}</span>
    </span>
  );
}
