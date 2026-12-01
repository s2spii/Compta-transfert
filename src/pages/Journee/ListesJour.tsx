/**
 * Listes détaillées et modifiables des opérations et des dépôts d'une journée : liens vers le
 * détail, validation / annulation (avec motif) / suppression via les repositories.
 *
 * D-19 (revue K, défaut n° 3) : valider un brouillon daté d'avant une journée clôturée demande
 * confirmation ; annuler ou supprimer une opération validée (ou un dépôt qui réduit la balance)
 * l'annonce dans le dialogue. Un double clic ne valide qu'une fois (verrou synchrone).
 */
import { useState } from 'react';
import { Link } from 'react-router';
import { annulerDepot, supprimerDepot } from '@/donnees/depots';
import { annulerOperation, supprimerOperation, validerOperation } from '@/donnees/operations';
import { chemins } from '@/chemins';
import type { Jour } from '@/domaine/dates';
import { formaterHeure } from '@/domaine/dates';
import { LIBELLES_OPERATEUR, LIBELLES_TYPE } from '@/domaine/operateurs';
import type { Depot, Operation } from '@/domaine/types';
import { messageErreur } from '@/donnees/erreurs';
import { useParametres } from '@/donnees/hooks';
import { LONGUEUR_MIN_MOTIF } from '@/donnees/operations';
import { useActionUnique } from '@/ui/actionUnique';
import { ActionsRepliees } from '@/ui/ActionsRepliees';
import { BadgeOperateur, BadgeStatut } from '@/ui/Badge';
import { Bouton, LienBouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { ConfirmerDialogue } from '@/ui/Dialogue';
import { EtatVide } from '@/ui/Etats';
import { IconePlus } from '@/ui/icones';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { Tableau, type ColonneTableau } from '@/ui/Tableau';
import { useToast } from '@/ui/Toasts';
import { AvertissementJoursClotures, useConfirmationEcritureAnterieure } from './ConfirmationAnterieure';

type Cible =
  | { sorte: 'annuler-operation'; operation: Operation }
  | { sorte: 'supprimer-operation'; operation: Operation }
  | { sorte: 'annuler-depot'; depot: Depot }
  | { sorte: 'supprimer-depot'; depot: Depot };

export interface PropsListesJour {
  jour: Jour;
  operations: readonly Operation[];
  depots: readonly Depot[];
  /** Actions possibles (journée ouverte). */
  modifiable: boolean;
}

function descriptionOperation(o: Operation): string {
  return `${LIBELLES_TYPE[o.type]} ${LIBELLES_OPERATEUR[o.operateur]} de ${formaterHeure(o.dateHeure)}`;
}

function descriptionDepot(d: Depot): string {
  return `dépôt de ${formaterHeure(d.dateHeure)}`;
}

export function ListesJour({ jour, operations, depots, modifiable }: PropsListesJour) {
  const toast = useToast();
  const parametres = useParametres();
  const [cible, setCible] = useState<Cible | null>(null);
  const confirmationAnterieure = useConfirmationEcritureAnterieure();
  const validation = useActionUnique();
  // Un dépôt annulé ou supprimé ne change l'ouverture des journées suivantes que s'il réduit la balance (D-05.6).
  const depotsComptent = parametres?.depotsReduisentBalance ?? true;

  function valider(o: Operation) {
    void validation.executer(async () => {
      try {
        if (!(await confirmationAnterieure.confirmer([o.jour]))) return;
        await validerOperation(o.id, { versionAttendue: o.version });
        toast.succes('Opération validée');
      } catch (e) {
        toast.erreur(messageErreur(e));
      }
    }, o.id);
  }

  const boutonsOperation = (o: Operation) => (
    <>
      {o.statut === 'brouillon' ? (
        <Bouton
          variante="secondaire"
          aria-label={`Valider l’opération : ${descriptionOperation(o)}`}
          onClick={() => valider(o)}
          chargement={validation.cle === o.id}
          disabled={validation.enCours}
        >
          Valider
        </Bouton>
      ) : null}
      {o.statut !== 'annulee' ? (
        <Bouton variante="discret" aria-label={`Annuler l’opération : ${descriptionOperation(o)}`} onClick={() => setCible({ sorte: 'annuler-operation', operation: o })}>
          Annuler
        </Bouton>
      ) : null}
      <Bouton variante="discret" aria-label={`Supprimer l’opération : ${descriptionOperation(o)}`} onClick={() => setCible({ sorte: 'supprimer-operation', operation: o })}>
        Supprimer
      </Bouton>
    </>
  );

  const boutonsDepot = (d: Depot) => (
    <>
      {d.statut === 'valide' ? (
        <Bouton variante="discret" aria-label={`Annuler le ${descriptionDepot(d)}`} onClick={() => setCible({ sorte: 'annuler-depot', depot: d })}>
          Annuler
        </Bouton>
      ) : null}
      <Bouton variante="discret" aria-label={`Supprimer le ${descriptionDepot(d)}`} onClick={() => setCible({ sorte: 'supprimer-depot', depot: d })}>
        Supprimer
      </Bouton>
    </>
  );

  const colonnesOperations: ColonneTableau<Operation>[] = [
    { cle: 'heure', entete: 'Heure', rendu: (o) => formaterHeure(o.dateHeure) },
    { cle: 'operateur', entete: 'Opérateur', rendu: (o) => <BadgeOperateur operateur={o.operateur} /> },
    { cle: 'type', entete: 'Type', rendu: (o) => LIBELLES_TYPE[o.type] },
    { cle: 'reference', entete: 'Référence', rendu: (o) => o.reference ?? o.mtcn ?? '—' },
    { cle: 'montant', entete: 'Montant', alignement: 'droite', rendu: (o) => <MontantAffiche centimes={o.montantCentimes} /> },
    { cle: 'statut', entete: 'Statut', rendu: (o) => <BadgeStatut entite="operation" statut={o.statut} /> },
    ...(modifiable
      ? [{ cle: 'actions', entete: 'Actions', alignement: 'droite' as const, rendu: (o: Operation) => <span className="flex flex-wrap justify-end gap-1">{boutonsOperation(o)}</span> }]
      : []),
  ];

  /**
   * Mobile : une ligne dense par opération (heure, opérateur, type, montant, statut), lien vers
   * le détail ; les actions sont repliées derrière « ⋯ ». Une journée chargée reste lisible.
   */
  const ligneMobileOperation = (o: Operation) => (
    <>
      <Link to={chemins.operation(o.id)} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-bouton py-1">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2.5">
            <span className="chiffres font-semibold text-bic">{formaterHeure(o.dateHeure)}</span>
            <BadgeOperateur operateur={o.operateur} />
          </span>
          <span className="truncate text-sm text-encre-douce">{LIBELLES_TYPE[o.type]}</span>
        </span>
        <span className="flex flex-col items-end gap-0.5 text-right">
          <MontantAffiche centimes={o.montantCentimes} />
          <BadgeStatut entite="operation" statut={o.statut} />
        </span>
      </Link>
      {modifiable ? <ActionsRepliees libelle={`Actions : ${descriptionOperation(o)}`}>{boutonsOperation(o)}</ActionsRepliees> : null}
    </>
  );

  const colonnesDepots: ColonneTableau<Depot>[] = [
    { cle: 'heure', entete: 'Heure', rendu: (d) => formaterHeure(d.dateHeure) },
    {
      cle: 'repartition',
      entete: 'Répartition',
      rendu: (d) => (
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          {d.repartition.map((l) => (
            <span key={l.operateur} className="inline-flex items-center gap-1.5">
              <BadgeOperateur operateur={l.operateur} />
              <MontantAffiche centimes={l.montantCentimes} />
            </span>
          ))}
        </span>
      ),
    },
    { cle: 'reference', entete: 'Référence', rendu: (d) => d.reference ?? '—' },
    { cle: 'montant', entete: 'Total', alignement: 'droite', rendu: (d) => <MontantAffiche centimes={d.montantCentimes} /> },
    { cle: 'statut', entete: 'Statut', rendu: (d) => <BadgeStatut entite="depot" statut={d.statut} /> },
    ...(modifiable
      ? [{ cle: 'actions', entete: 'Actions', alignement: 'droite' as const, rendu: (d: Depot) => <span className="flex flex-wrap justify-end gap-1">{boutonsDepot(d)}</span> }]
      : []),
  ];

  const ligneMobileDepot = (d: Depot) => (
    <>
      <Link to={chemins.depot(d.id)} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-bouton py-1">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="chiffres font-semibold text-bic">{formaterHeure(d.dateHeure)}</span>
          <span className="flex flex-wrap gap-x-2 text-sm">
            {d.repartition.map((l) => (
              <BadgeOperateur key={l.operateur} operateur={l.operateur} />
            ))}
          </span>
        </span>
        <span className="flex flex-col items-end gap-0.5 text-right">
          <MontantAffiche centimes={d.montantCentimes} />
          <BadgeStatut entite="depot" statut={d.statut} />
        </span>
      </Link>
      {modifiable ? <ActionsRepliees libelle={`Actions : ${descriptionDepot(d)}`}>{boutonsDepot(d)}</ActionsRepliees> : null}
    </>
  );

  const fermer = () => setCible(null);

  return (
    <>
      <Carte
        titre={`Opérations du jour (${operations.length})`}
        actions={
          modifiable ? (
            <LienBouton variante="principal" icone={<IconePlus />} to={`${chemins.nouvelleOperation}?jour=${jour}`}>
              Ajouter une opération
            </LienBouton>
          ) : undefined
        }
      >
        <Tableau
          colonnes={colonnesOperations}
          lignes={operations}
          cleLigne={(o) => o.id}
          legende="Opérations du jour"
          lienLigne={(o) => chemins.operation(o.id)}
          ligneMobile={ligneMobileOperation}
          classeLigne={(o) => (o.statut === 'annulee' ? 'opacity-70' : undefined)}
          vide={<EtatVide titre="Aucune opération ce jour-là" message="Les opérations saisies à cette date apparaîtront ici." />}
        />
      </Carte>

      <Carte
        titre={`Dépôts en banque du jour (${depots.length})`}
        actions={
          modifiable ? (
            <LienBouton icone={<IconePlus />} to={`${chemins.nouveauDepot}?jour=${jour}`}>
              Nouveau dépôt
            </LienBouton>
          ) : undefined
        }
      >
        <Tableau
          colonnes={colonnesDepots}
          lignes={depots}
          cleLigne={(d) => d.id}
          legende="Dépôts en banque du jour"
          lienLigne={(d) => chemins.depot(d.id)}
          ligneMobile={ligneMobileDepot}
          classeLigne={(d) => (d.statut === 'annule' ? 'opacity-70' : undefined)}
          vide={<EtatVide titre="Aucun dépôt ce jour-là" message="Les dépôts en banque de la journée apparaîtront ici." />}
        />
      </Carte>

      <ConfirmerDialogue
        ouvert={cible?.sorte === 'annuler-operation'}
        onFermer={fermer}
        titre="Annuler cette opération ?"
        message={
          <>
            <p>Elle restera visible mais ne comptera plus dans les balances.</p>
            {cible?.sorte === 'annuler-operation' && cible.operation.statut === 'validee' ? <AvertissementJoursClotures jours={[cible.operation.jour]} /> : null}
          </>
        }
        libelleConfirmer="Annuler l’opération"
        libelleAnnuler="Garder l’opération"
        justification={{ libelle: 'Motif de l’annulation', minimum: LONGUEUR_MIN_MOTIF }}
        onConfirmer={async (motif) => {
          if (cible?.sorte !== 'annuler-operation') return;
          await annulerOperation(cible.operation.id, motif, { versionAttendue: cible.operation.version });
          toast.succes('Opération annulée');
        }}
      />
      <ConfirmerDialogue
        ouvert={cible?.sorte === 'supprimer-operation'}
        onFermer={fermer}
        titre="Supprimer cette opération ?"
        message={
          <>
            <p>Elle sera placée dans la corbeille et ne comptera plus dans les balances. Vous pourrez la restaurer.</p>
            {cible?.sorte === 'supprimer-operation' && cible.operation.statut === 'validee' ? <AvertissementJoursClotures jours={[cible.operation.jour]} /> : null}
          </>
        }
        libelleConfirmer="Supprimer"
        libelleAnnuler="Garder l’opération"
        onConfirmer={async () => {
          if (cible?.sorte !== 'supprimer-operation') return;
          await supprimerOperation(cible.operation.id, { versionAttendue: cible.operation.version });
          toast.succes('Opération supprimée');
        }}
      />
      <ConfirmerDialogue
        ouvert={cible?.sorte === 'annuler-depot'}
        onFermer={fermer}
        titre="Annuler ce dépôt ?"
        message={
          <>
            <p>Il restera visible mais ne comptera plus dans les balances.</p>
            {cible?.sorte === 'annuler-depot' && cible.depot.statut === 'valide' && depotsComptent ? <AvertissementJoursClotures jours={[cible.depot.jour]} /> : null}
          </>
        }
        libelleConfirmer="Annuler le dépôt"
        libelleAnnuler="Garder le dépôt"
        justification={{ libelle: 'Motif de l’annulation', minimum: LONGUEUR_MIN_MOTIF }}
        onConfirmer={async (motif) => {
          if (cible?.sorte !== 'annuler-depot') return;
          await annulerDepot(cible.depot.id, motif, { versionAttendue: cible.depot.version });
          toast.succes('Dépôt annulé');
        }}
      />
      <ConfirmerDialogue
        ouvert={cible?.sorte === 'supprimer-depot'}
        onFermer={fermer}
        titre="Supprimer ce dépôt ?"
        message={
          <>
            <p>Il sera placé dans la corbeille et ne comptera plus dans les balances. Vous pourrez le restaurer.</p>
            {cible?.sorte === 'supprimer-depot' && cible.depot.statut === 'valide' && depotsComptent ? <AvertissementJoursClotures jours={[cible.depot.jour]} /> : null}
          </>
        }
        libelleConfirmer="Supprimer"
        libelleAnnuler="Garder le dépôt"
        onConfirmer={async () => {
          if (cible?.sorte !== 'supprimer-depot') return;
          await supprimerDepot(cible.depot.id, { versionAttendue: cible.depot.version });
          toast.succes('Dépôt supprimé');
        }}
      />
      {confirmationAnterieure.dialogue}
    </>
  );
}

