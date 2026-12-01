/**
 * D-19 : une écriture (opération, dépôt) datée d'AVANT une journée clôturée reste possible, mais
 * elle change l'ouverture de cette journée (et des suivantes) : l'interface demande une
 * confirmation explicite qui les nomme. Les journées clôturées FIGÉES gardent leurs montants ;
 * l'écart apparaît ensuite comme « Écart depuis la clôture ». Les journées clôturées avant D-19
 * (sans montants figés) sont recalculées : la confirmation le dit (revue K, défaut n° 5).
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { formaterJour, type Jour } from '@/domaine/dates';
import { journeesClotureesApres, type JourneeClotureeApres } from '@/donnees/journees';
import { Bouton } from '@/ui/Bouton';
import { Dialogue } from '@/ui/Dialogue';
import { IconeAlerte } from '@/ui/icones';

const JOURS_AFFICHES = 8;

function listeJours(jours: readonly Jour[]): string {
  const affiches = jours.slice(0, JOURS_AFFICHES).map((j) => formaterJour(j));
  const reste = jours.length - affiches.length;
  return `${affiches.join(', ')}${reste > 0 ? ` et ${reste} autre${reste > 1 ? 's' : ''}` : ''}`;
}

/** « Cette modification changera l’ouverture des journées clôturées suivantes : 28/11/2026, 29/11/2026. » */
export function messageJoursClotures(jours: readonly Jour[]): string {
  const liste = listeJours(jours);
  return jours.length === 1
    ? `Cette modification changera l’ouverture de la journée clôturée suivante : ${liste}.`
    : `Cette modification changera l’ouverture des journées clôturées suivantes : ${liste}.`;
}

/** Détail par catégorie, quand des journées clôturées n'ont pas de montants figés (sinon `null`). */
function detailFigeage(journees: readonly JourneeClotureeApres[]): { figees: string | null; nonFigees: string } | null {
  const nonFigees = journees.filter((j) => !j.figee).map((j) => j.jour);
  if (nonFigees.length === 0) return null;
  const figees = journees.filter((j) => j.figee).map((j) => j.jour);
  return {
    figees: figees.length > 0 ? `Montants figés conservés, l’écart sera signalé : ${listeJours(figees)}.` : null,
    nonFigees: `Clôturée${nonFigees.length > 1 ? 's' : ''} avant cette version, sans montants figés : leurs montants seront recalculés : ${listeJours(nonFigees)}.`,
  };
}

/** Journées clôturées postérieures au plus ancien des jours donnés (réactif). */
export function useJoursCloturesApres(jours: readonly Jour[]): JourneeClotureeApres[] | undefined {
  const premier = jours.length > 0 ? [...jours].sort()[0]! : null;
  return useLiveQuery(() => (premier ? journeesClotureesApres(premier) : Promise.resolve([])), [premier]);
}

/** Avertissement à placer dans un dialogue de confirmation (annulation, suppression…). */
export function AvertissementJoursClotures({ jours }: { jours: readonly Jour[] }) {
  const clotures = useJoursCloturesApres(jours);
  if (!clotures || clotures.length === 0) return null;
  const detail = detailFigeage(clotures);
  return (
    <div role="note" className="mt-2 flex items-start gap-2 rounded-champ bg-attention-fond p-3 text-attention">
      <IconeAlerte className="mt-0.5 shrink-0" />
      <div className="flex flex-col gap-1">
        <p className="font-semibold">{messageJoursClotures(clotures.map((j) => j.jour))}</p>
        {detail?.figees ? <p>{detail.figees}</p> : null}
        {detail ? <p>{detail.nonFigees}</p> : null}
      </div>
    </div>
  );
}

export interface ConfirmationEcritureAnterieure {
  /**
   * Résout `true` si l'écriture peut avoir lieu (aucune journée clôturée postérieure, ou
   * confirmation de l'utilisateur), `false` si l'utilisateur renonce.
   */
  confirmer: (jours: readonly Jour[]) => Promise<boolean>;
  dialogue: ReactNode;
}

export function useConfirmationEcritureAnterieure(): ConfirmationEcritureAnterieure {
  const [demande, setDemande] = useState<JourneeClotureeApres[] | null>(null);
  const resolution = useRef<((ok: boolean) => void) | null>(null);

  const confirmer = useCallback(async (jours: readonly Jour[]) => {
    if (jours.length === 0) return true;
    const clotures = await journeesClotureesApres([...jours].sort()[0]!);
    if (clotures.length === 0) return true;
    resolution.current?.(false);
    return new Promise<boolean>((resoudre) => {
      resolution.current = resoudre;
      setDemande(clotures);
    });
  }, []);

  const repondre = (ok: boolean) => {
    resolution.current?.(ok);
    resolution.current = null;
    setDemande(null);
  };

  const detail = demande ? detailFigeage(demande) : null;
  const figees = demande?.some((j) => j.figee) ?? false;
  const dialogue = (
    <Dialogue
      ouvert={demande !== null}
      onFermer={() => repondre(false)}
      titre="Modifier une journée antérieure à une clôture ?"
      actions={
        <>
          <Bouton onClick={() => repondre(false)}>Annuler</Bouton>
          <Bouton variante="principal" onClick={() => repondre(true)} data-action-principale>
            Enregistrer quand même
          </Bouton>
        </>
      }
    >
      {demande ? (
        <div className="flex flex-col gap-2">
          <p className="font-semibold">{messageJoursClotures(demande.map((j) => j.jour))}</p>
          {detail ? (
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {detail.figees ? <li>{detail.figees}</li> : null}
              <li>{detail.nonFigees}</li>
            </ul>
          ) : null}
          {figees ? (
            <p>
              {detail ? 'Les journées aux montants figés restent clôturées avec ces montants' : 'Ces journées restent clôturées avec leurs montants figés'} ; la
              différence apparaîtra comme « Écart depuis la clôture » et une alerte la signalera. Pour figer les nouveaux montants, il faudra rouvrir
              puis clôturer à nouveau ces journées.
            </p>
          ) : null}
          {detail ? (
            <p>
              Les journées clôturées avant cette version n’ont pas de montants figés : leurs montants affichés (ouverture, clôture calculée, écarts de
              rapprochement) seront recalculés, sans signalement d’écart.
            </p>
          ) : null}
        </div>
      ) : null}
    </Dialogue>
  );

  return { confirmer, dialogue };
}
