/**
 * Saisie d'un dépôt en banque (`/depots/nouveau`, pré-remplissage `?jour=AAAA-MM-JJ`).
 */
import { useSearchParams } from 'react-router';
import { chemins } from '@/chemins';
import { estJourValide } from '@/domaine/dates';
import { EnTetePage } from '@/ui/Navigation';
import { FormulaireDepot } from './FormulaireDepot';

export default function PageNouveauDepot() {
  const [params] = useSearchParams();
  const jour = params.get('jour') ?? undefined;
  return (
    <>
      <EnTetePage
        titre="Nouveau dépôt"
        description="Notez l’argent déposé à la banque et l’opérateur concerné."
        retour={{ vers: chemins.depots, libelle: 'Dépôts' }}
      />
      <div className="max-w-3xl">
        <FormulaireDepot jour={jour && estJourValide(jour) ? jour : undefined} />
      </div>
    </>
  );
}
