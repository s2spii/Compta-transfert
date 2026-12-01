/**
 * Journée clôturée aux montants figés (D-19) : rappel que les montants affichés sont ceux de la
 * clôture et, si le recalcul actuel de l'historique donne d'autres MONTANTS, « Écart depuis la
 * clôture » avec ses causes (écriture antérieure, paramètre de calcul modifié, ou les deux).
 *
 * Revue K (défaut n° 5) : un paramètre modifié sans effet chiffré n'est pas un écart (simple
 * note discrète, pas d'encadré d'alerte).
 */
import type { RecapJournee } from '@/domaine/calculs/journee';
import { formaterDateHeure } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import type { Journee } from '@/domaine/types';
import { IconeAlerte } from '@/ui/icones';

const CAUSE_ECRITURES = 'une opération ou un dépôt daté d’un jour antérieur a été ajouté, modifié ou retiré depuis la clôture';
const CAUSE_PARAMETRES = 'les paramètres de calcul (frais intégrés à la balance, effet des dépôts ou devise) ont changé depuis la clôture';

/** « à la clôture du 28/11/2026 20:00 », ou la date du dernier refigeage (retrait de la démonstration). */
function origineFigeage(journee: Journee): string {
  const dernier = [...journee.historique].reverse().find((e) => e.action === 'cloture' || e.action === 'refigeage');
  if (dernier?.action === 'refigeage') {
    return ` à la clôture, puis refigés le ${formaterDateHeure(dernier.le)}${dernier.justification ? ` (${dernier.justification.toLowerCase()})` : ''}`;
  }
  const le = journee.figee?.le ?? journee.clotureeLe;
  return ` à la clôture${le ? ` du ${formaterDateHeure(le)}` : ''}`;
}

/** Explication de la différence, selon ses causes. */
function explication(causes: { ecritures: boolean; parametres: boolean }, parametresModifies: boolean): string {
  if (causes.ecritures && causes.parametres) {
    return `Le calcul actuel de l’historique donne d’autres montants, pour deux raisons : ${CAUSE_ECRITURES}, et ${CAUSE_PARAMETRES}.`;
  }
  if (causes.parametres) return `Le calcul actuel de l’historique donne d’autres montants : ${CAUSE_PARAMETRES}.`;
  const complement = parametresModifies ? ' Les paramètres de calcul ont aussi été modifiés, mais sans effet sur les montants de cette journée.' : '';
  return `Le calcul actuel de l’historique donne d’autres montants : ${CAUSE_ECRITURES}.${complement}`;
}

export function EcartDepuisCloture({ recap, journee }: { recap: RecapJournee; journee: Journee }) {
  const ecart = recap.ecartDepuisCloture;
  if (!recap.figee || !ecart) return null;
  const origine = origineFigeage(journee);
  if (!ecart.montantsModifies) {
    return (
      <p className="text-encre-douce">
        Montants figés{origine} : ils correspondent au calcul actuel de l’historique.
        {ecart.parametresModifies ? ' Les paramètres de calcul ont été modifiés depuis la clôture, sans effet sur les montants de cette journée.' : ''}
      </p>
    );
  }
  const details = OPERATEURS_ORDONNES.filter((op) => ecart.parOperateur[op] !== 0);
  const clotureChangee = ecart.globalCentimes !== 0 || details.length > 0;
  return (
    <div role="note" aria-label="Écart depuis la clôture" className="flex gap-3 rounded-carte border border-attention bg-attention-fond p-3 text-attention">
      <IconeAlerte className="mt-0.5 shrink-0" />
      <div className="flex flex-col gap-1">
        {clotureChangee ? (
          <p className="font-semibold">
            Écart depuis la clôture : <span className="chiffres">{formaterMontant(ecart.globalCentimes, 'EUR', { signe: 'toujours' })}</span>
            {details.length > 0 ? (
              <span className="font-normal">
                {' '}
                ({details.map((op) => `${LIBELLES_OPERATEUR[op]} ${formaterMontant(ecart.parOperateur[op], 'EUR', { signe: 'toujours' })}`).join(', ')})
              </span>
            ) : null}
          </p>
        ) : (
          <p className="font-semibold">Montants modifiés depuis la clôture : la clôture calculée est inchangée, mais l’ouverture ou les totaux du jour diffèrent.</p>
        )}
        <p className="text-encre">
          Les montants affichés sont les montants figés{origine} : les écarts de rapprochement restent mesurés sur cette clôture.{' '}
          {explication(ecart.causes, ecart.parametresModifies)} Pour figer les nouveaux montants, rouvrez puis clôturez à nouveau la journée.
        </p>
      </div>
    </div>
  );
}
