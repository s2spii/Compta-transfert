/**
 * Actions sur une opération (valider, annuler avec motif, supprimer, restaurer) partagées par la
 * liste et le détail. Le hook renvoie les gestionnaires et le JSX des dialogues à monter dans la page.
 */
import { useCallback, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { chemins } from '@/chemins';
import { decrireOperation, annulerOperation, LONGUEUR_MIN_MOTIF, restaurerOperation, supprimerOperation, validerOperation } from '@/donnees/operations';
import { ErreurJourneeCloturee, messageErreur } from '@/donnees/erreurs';
import type { Operation } from '@/domaine/types';
import { ConfirmerDialogue } from '@/ui/Dialogue';
import { useToast } from '@/ui/Toasts';
import { AvertissementJoursClotures, useConfirmationEcritureAnterieure } from '../Journee/ConfirmationAnterieure';

type Demande = { action: 'annuler' | 'supprimer'; operation: Operation } | null;

export interface ActionsOperation {
  valider: (op: Operation) => Promise<boolean>;
  restaurer: (op: Operation) => Promise<boolean>;
  demanderAnnulation: (op: Operation) => void;
  demanderSuppression: (op: Operation) => void;
  dialogues: ReactNode;
}

export function useActionsOperation(options: { apresSuppression?: () => void } = {}): ActionsOperation {
  const toast = useToast();
  const naviguer = useNavigate();
  const [demande, setDemande] = useState<Demande>(null);
  const { apresSuppression } = options;
  // D-19 : valider ou restaurer une opération datée d'avant une clôture change l'ouverture des
  // journées clôturées suivantes ; annuler ou supprimer une opération validée aussi (avertissement).
  const confirmationAnterieure = useConfirmationEcritureAnterieure();
  const { confirmer: confirmerAnterieure } = confirmationAnterieure;

  const signaler = useCallback(
    (e: unknown) => {
      const action =
        e instanceof ErreurJourneeCloturee
          ? { libelle: 'Ouvrir la journée', onClick: () => void naviguer(chemins.journee(e.jour)) }
          : undefined;
      toast.erreur(messageErreur(e), action ? { action } : {});
    },
    [naviguer, toast],
  );

  const valider = useCallback(
    async (op: Operation) => {
      try {
        if (!(await confirmerAnterieure([op.jour]))) return false;
        await validerOperation(op.id, { versionAttendue: op.version });
        toast.succes('Opération validée');
        return true;
      } catch (e) {
        signaler(e);
        return false;
      }
    },
    [signaler, toast, confirmerAnterieure],
  );

  const restaurer = useCallback(
    async (op: Operation) => {
      try {
        if (op.statut === 'validee' && !(await confirmerAnterieure([op.jour]))) return false;
        await restaurerOperation(op.id);
        toast.succes('Opération restaurée');
        return true;
      } catch (e) {
        signaler(e);
        return false;
      }
    },
    [signaler, toast, confirmerAnterieure],
  );

  const fermer = useCallback(() => setDemande(null), []);

  const dialogues = (
    <>
      <ConfirmerDialogue
        ouvert={demande?.action === 'annuler'}
        onFermer={fermer}
        titre="Annuler cette opération ?"
        message={
          <>
            <p>{demande ? decrireOperation(demande.operation) : null}</p>
            <p className="mt-2 text-encre-douce">Elle restera visible dans la liste mais ne comptera plus dans les balances.</p>
            {demande?.operation.statut === 'validee' ? <AvertissementJoursClotures jours={[demande.operation.jour]} /> : null}
          </>
        }
        libelleConfirmer="Annuler l’opération"
        libelleAnnuler="Garder l’opération"
        justification={{ libelle: 'Motif de l’annulation', minimum: LONGUEUR_MIN_MOTIF }}
        onConfirmer={async (motif) => {
          if (!demande) return;
          await annulerOperation(demande.operation.id, motif, { versionAttendue: demande.operation.version });
          toast.succes('Opération annulée');
        }}
      />
      <ConfirmerDialogue
        ouvert={demande?.action === 'supprimer'}
        onFermer={fermer}
        titre="Supprimer cette opération ?"
        message={
          <>
            <p>{demande ? decrireOperation(demande.operation) : null}</p>
            <p className="mt-2 text-encre-douce">Elle part dans la corbeille : vous pourrez la restaurer tant que vous ne l’avez pas supprimée définitivement.</p>
            {demande?.operation.statut === 'validee' ? <AvertissementJoursClotures jours={[demande.operation.jour]} /> : null}
          </>
        }
        libelleConfirmer="Supprimer"
        libelleAnnuler="Garder l’opération"
        onConfirmer={async () => {
          if (!demande) return;
          const op = demande.operation;
          await supprimerOperation(op.id, { versionAttendue: op.version });
          toast.succes('Opération supprimée', {
            action: { libelle: 'Restaurer', onClick: () => void restaurerOperation(op.id).then(() => toast.succes('Opération restaurée'), signaler) },
          });
          apresSuppression?.();
        }}
      />
      {confirmationAnterieure.dialogue}
    </>
  );

  return {
    valider,
    restaurer,
    demanderAnnulation: (operation) => setDemande({ action: 'annuler', operation }),
    demanderSuppression: (operation) => setDemande({ action: 'supprimer', operation }),
    dialogues,
  };
}
