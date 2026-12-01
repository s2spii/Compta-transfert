/**
 * Actions sur une opération (valider, annuler avec motif, supprimer, restaurer) partagées par la
 * liste et le détail. Le hook renvoie les gestionnaires et le JSX des dialogues à monter dans la page.
 */
import { useCallback, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { chemins } from '@/chemins';
import { decrireOperation, annulerOperation, LONGUEUR_MIN_MOTIF, restaurerOperation, supprimerOperation, validerOperation } from '@/donnees/operations';
import { ErreurJourneeCloturee, messageErreur } from '@/donnees/erreurs';
import { joursCloturesApres } from '@/donnees/journees';
import type { Operation } from '@/domaine/types';
import { useActionUnique } from '@/ui/actionUnique';
import { ConfirmerDialogue } from '@/ui/Dialogue';
import { useToast } from '@/ui/Toasts';
import { AvertissementJoursClotures, useConfirmationEcritureAnterieure } from '../Journee/ConfirmationAnterieure';

type Demande = { action: 'annuler' | 'supprimer'; operation: Operation } | null;

export interface ActionsOperation {
  /** Résout `false` sans rien faire si une autre validation ou restauration est en cours (revue K). */
  valider: (op: Operation) => Promise<boolean>;
  restaurer: (op: Operation) => Promise<boolean>;
  /** Vrai pendant une validation ou une restauration (désactiver les boutons). */
  enCours: boolean;
  /** Identifiant de l'opération en cours de validation ou de restauration. */
  idEnCours: string | null;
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
  // Revue K (défaut n° 2) : une validation ou restauration à la fois (verrou synchrone posé avant
  // la confirmation D-19, qui lit la base).
  const action = useActionUnique();
  const { executer } = action;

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
    async (op: Operation) =>
      (await executer(async () => {
        try {
          if (!(await confirmerAnterieure([op.jour]))) return false;
          await validerOperation(op.id, { versionAttendue: op.version });
          toast.succes('Opération validée');
          return true;
        } catch (e) {
          signaler(e);
          return false;
        }
      }, op.id)) ?? false,
    [signaler, toast, confirmerAnterieure, executer],
  );

  const restaurer = useCallback(
    async (op: Operation) =>
      (await executer(async () => {
        try {
          if (op.statut === 'validee' && !(await confirmerAnterieure([op.jour]))) return false;
          await restaurerOperation(op.id);
          toast.succes('Opération restaurée');
          return true;
        } catch (e) {
          signaler(e);
          return false;
        }
      }, op.id)) ?? false,
    [signaler, toast, confirmerAnterieure, executer],
  );

  /**
   * « Restaurer » depuis la notification de suppression (D-19, revue K) : la page qui portait les
   * dialogues a pu être quittée ; une opération validée datée d'avant une journée clôturée se
   * restaure donc depuis la corbeille, qui demande la confirmation.
   */
  const restaurerDepuisNotification = useCallback(
    async (op: Operation) => {
      try {
        if (op.statut === 'validee' && (await joursCloturesApres(op.jour)).length > 0) {
          toast.info('Cette opération est datée d’avant une journée clôturée : restaurez-la depuis la corbeille, qui vous demandera confirmation.', {
            action: { libelle: 'Ouvrir la corbeille', onClick: () => void naviguer(chemins.corbeille) },
          });
          return;
        }
        await restaurerOperation(op.id);
        toast.succes('Opération restaurée');
      } catch (e) {
        signaler(e);
      }
    },
    [naviguer, signaler, toast],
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
            action: { libelle: 'Restaurer', onClick: () => void restaurerDepuisNotification(op) },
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
    enCours: action.enCours,
    idEnCours: action.cle,
    demanderAnnulation: (operation) => setDemande({ action: 'annuler', operation }),
    demanderSuppression: (operation) => setDemande({ action: 'supprimer', operation }),
    dialogues,
  };
}
