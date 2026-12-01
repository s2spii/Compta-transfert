/**
 * Journée clôturée aux montants figés (D-19) : rappel que les montants affichés sont ceux de la
 * clôture et, si le recalcul actuel de l'historique diffère, « Écart depuis la clôture » avec son
 * explication (écriture antérieure, paramètre de calcul modifié).
 */
import type { RecapJournee } from '@/domaine/calculs/journee';
import { formaterDateHeure } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import type { Journee } from '@/domaine/types';
import { IconeAlerte } from '@/ui/icones';

export function EcartDepuisCloture({ recap, journee }: { recap: RecapJournee; journee: Journee }) {
  const ecart = recap.ecartDepuisCloture;
  if (!recap.figee || !ecart) return null;
  const le = journee.figee?.le ?? journee.clotureeLe;
  const details = OPERATEURS_ORDONNES.filter((op) => ecart.parOperateur[op] !== 0);
  const inchange = details.length === 0 && ecart.globalCentimes === 0 && !ecart.parametresModifies;
  if (inchange) {
    return (
      <p className="text-encre-douce">
        Montants figés à la clôture{le ? ` du ${formaterDateHeure(le)}` : ''} : ils correspondent au calcul actuel de l’historique.
      </p>
    );
  }
  return (
    <div role="note" aria-label="Écart depuis la clôture" className="flex gap-3 rounded-carte border border-attention bg-attention-fond p-3 text-attention">
      <IconeAlerte className="mt-0.5 shrink-0" />
      <div className="flex flex-col gap-1">
        <p className="font-semibold">
          Écart depuis la clôture : <span className="chiffres">{formaterMontant(ecart.globalCentimes, 'EUR', { signe: 'toujours' })}</span>
          {details.length > 0 ? (
            <span className="font-normal">
              {' '}
              ({details.map((op) => `${LIBELLES_OPERATEUR[op]} ${formaterMontant(ecart.parOperateur[op], 'EUR', { signe: 'toujours' })}`).join(', ')})
            </span>
          ) : null}
        </p>
        <p className="text-encre">
          Les montants affichés sont les montants figés à la clôture{le ? ` du ${formaterDateHeure(le)}` : ''} : les écarts de rapprochement
          restent mesurés sur cette clôture. Le calcul actuel de l’historique donne une clôture différente
          {ecart.parametresModifies
            ? ' : les paramètres de calcul (frais intégrés à la balance, effet des dépôts ou devise) ont changé depuis la clôture'
            : ' : une opération ou un dépôt daté d’un jour antérieur a été ajouté, modifié ou retiré depuis la clôture'}
          . Pour figer les nouveaux montants, rouvrez puis clôturez à nouveau la journée.
        </p>
      </div>
    </div>
  );
}
