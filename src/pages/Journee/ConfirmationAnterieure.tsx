/**
 * D-19 : une écriture (opération, dépôt) datée d'AVANT une journée clôturée reste possible, mais
 * elle change l'ouverture de cette journée (et des suivantes) : l'interface demande une
 * confirmation explicite qui les nomme. Les journées clôturées gardent leurs montants figés ;
 * l'écart apparaît ensuite comme « Écart depuis la clôture ».
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { formaterJour, type Jour } from '@/domaine/dates';
import { joursCloturesApres } from '@/donnees/journees';
import { Bouton } from '@/ui/Bouton';
import { Dialogue } from '@/ui/Dialogue';
import { IconeAlerte } from '@/ui/icones';

const JOURS_AFFICHES = 8;

/** « Cette modification changera l’ouverture des journées clôturées suivantes : 28/11/2026, 29/11/2026. » */
export function messageJoursClotures(jours: readonly Jour[]): string {
  const affiches = jours.slice(0, JOURS_AFFICHES).map((j) => formaterJour(j));
  const reste = jours.length - affiches.length;
  const liste = `${affiches.join(', ')}${reste > 0 ? ` et ${reste} autre${reste > 1 ? 's' : ''}` : ''}`;
  return jours.length === 1
    ? `Cette modification changera l’ouverture de la journée clôturée suivante : ${liste}.`
    : `Cette modification changera l’ouverture des journées clôturées suivantes : ${liste}.`;
}

/** Journées clôturées postérieures au plus ancien des jours donnés (réactif). */
export function useJoursCloturesApres(jours: readonly Jour[]): Jour[] | undefined {
  const premier = jours.length > 0 ? [...jours].sort()[0]! : null;
  return useLiveQuery(() => (premier ? joursCloturesApres(premier) : Promise.resolve([])), [premier]);
}

/** Avertissement à placer dans un dialogue de confirmation (annulation, suppression…). */
export function AvertissementJoursClotures({ jours }: { jours: readonly Jour[] }) {
  const clotures = useJoursCloturesApres(jours);
  if (!clotures || clotures.length === 0) return null;
  return (
    <p role="note" className="mt-2 flex items-start gap-2 rounded-champ bg-attention-fond p-3 font-semibold text-attention">
      <IconeAlerte className="mt-0.5 shrink-0" />
      <span>{messageJoursClotures(clotures)}</span>
    </p>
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
  const [demande, setDemande] = useState<Jour[] | null>(null);
  const resolution = useRef<((ok: boolean) => void) | null>(null);

  const confirmer = useCallback(async (jours: readonly Jour[]) => {
    if (jours.length === 0) return true;
    const clotures = await joursCloturesApres([...jours].sort()[0]!);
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
          <p className="font-semibold">{messageJoursClotures(demande)}</p>
          <p>
            Ces journées restent clôturées avec leurs montants figés ; la différence apparaîtra comme « Écart depuis la clôture » et une
            alerte la signalera. Pour figer les nouveaux montants, il faudra rouvrir puis clôturer à nouveau ces journées.
          </p>
        </div>
      ) : null}
    </Dialogue>
  );

  return { confirmer, dialogue };
}
