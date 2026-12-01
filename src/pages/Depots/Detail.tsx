/**
 * Détail d'un dépôt (`/depots/:id`) : informations, justificatif, modification, annulation,
 * corbeille / restauration et historique tiré du journal d'audit.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import { chemins } from '@/chemins';
import { formaterDateHeure } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR } from '@/domaine/operateurs';
import type { AuditEntree, Depot } from '@/domaine/types';
import { annulerDepot, restaurerDepot, supprimerDepot } from '@/donnees/depots';
import { historiqueEntite } from '@/donnees/audit';
import { useDepot, useParametres } from '@/donnees/hooks';
import { LONGUEUR_MIN_MOTIF } from '@/donnees/operations';
import { messageErreur } from '@/donnees/erreurs';
import { Badge, BadgeOperateur, BadgeStatut } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { ConfirmerDialogue } from '@/ui/Dialogue';
import { EtatVide, Squelette } from '@/ui/Etats';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { EnTetePage } from '@/ui/Navigation';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { DetailEntreeAudit } from '../Audit/DiffAudit';
import { LIBELLES_ACTION_AUDIT } from '../Audit/outils';
import { AvertissementJoursClotures, useConfirmationEcritureAnterieure } from '../Journee/ConfirmationAnterieure';
import { FormulaireDepot } from './FormulaireDepot';
import { PieceJointeVue } from './PieceJointe';

function Ligne({ libelle, children }: { libelle: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-0.5 py-2 sm:grid-cols-[12rem_1fr] sm:gap-4">
      <dt className="text-encre-douce">{libelle}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

function Historique({ depotId }: { depotId: string }) {
  const entrees = useLiveQuery(() => historiqueEntite('depot', depotId), [depotId]);
  const [ouverte, setOuverte] = useState<string | null>(null);
  if (entrees === undefined) return <Squelette lignes={3} libelle="Chargement de l’historique…" />;
  if (entrees.length === 0) return <p className="text-encre-douce">Aucun historique pour ce dépôt.</p>;
  const recentes: AuditEntree[] = [...entrees].reverse();
  return (
    <ol className="flex flex-col gap-2">
      {recentes.map((e) => (
        <li key={e.id} className="rounded-champ border border-trait px-3 py-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <time dateTime={e.horodatage} className="chiffres font-semibold">
              {formaterDateHeure(e.horodatage)}
            </time>
            <Badge ton="bic">{LIBELLES_ACTION_AUDIT[e.action]}</Badge>
            <span className="text-encre-douce">Poste : {e.poste}</span>
          </div>
          <p className="mt-1 break-words">{e.resume}</p>
          {e.avant !== undefined || e.apres !== undefined ? (
            <>
              <Bouton variante="discret" aria-expanded={ouverte === e.id} onClick={() => setOuverte(ouverte === e.id ? null : e.id)}>
                {ouverte === e.id ? 'Masquer le détail' : 'Voir ce qui a changé'}
              </Bouton>
              {ouverte === e.id ? (
                <div className="mt-2 border-t border-trait pt-3">
                  <DetailEntreeAudit entree={{ ...e, entiteId: undefined }} entiteExiste={false} />
                </div>
              ) : null}
            </>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function Fiche({ depot }: { depot: Depot }) {
  return (
    <Carte titre="Informations" registre>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <BadgeStatut entite="depot" statut={depot.statut} />
        {depot.supprimeLe ? <Badge ton="critique">Dans la corbeille</Badge> : null}
      </div>
      <dl className="divide-y divide-trait">
        <Ligne libelle="Montant">
          <MontantAffiche centimes={depot.montantCentimes} devise={depot.devise} taille="lg" />
        </Ligne>
        <Ligne libelle="Date et heure">
          <span className="chiffres">{formaterDateHeure(depot.dateHeure)}</span>
        </Ligne>
        <Ligne libelle="Répartition">
          <ul className="flex flex-col gap-1">
            {depot.repartition.map((l) => (
              <li key={l.operateur} className="flex flex-wrap items-center gap-x-3">
                <BadgeOperateur operateur={l.operateur} format="long" />
                <span className="chiffres">{formaterMontant(l.montantCentimes, depot.devise)}</span>
              </li>
            ))}
          </ul>
        </Ligne>
        <Ligne libelle="Référence">{depot.reference ?? '—'}</Ligne>
        <Ligne libelle="Banque">{depot.banque ?? '—'}</Ligne>
        <Ligne libelle="Compte">
          <span className="chiffres">{depot.compteMasque ?? '—'}</span>
        </Ligne>
        <Ligne libelle="Commentaire">{depot.commentaire ?? '—'}</Ligne>
        {depot.motifAnnulation ? <Ligne libelle="Motif d’annulation">{depot.motifAnnulation}</Ligne> : null}
        <Ligne libelle="Saisi par">
          {depot.creePar}, le <span className="chiffres">{formaterDateHeure(depot.creeLe)}</span>
        </Ligne>
        {depot.version > 1 ? (
          <Ligne libelle="Dernière modification">
            {depot.modifiePar}, le <span className="chiffres">{formaterDateHeure(depot.modifieLe)}</span>
          </Ligne>
        ) : null}
      </dl>
    </Carte>
  );
}

export default function PageDetailDepot() {
  const { id } = useParams();
  const depot = useDepot(id);
  const naviguer = useNavigate();
  const toast = useToast();
  const [edition, setEdition] = useState(false);
  const [dialogue, setDialogue] = useState<'annuler' | 'supprimer' | null>(null);
  const confirmationAnterieure = useConfirmationEcritureAnterieure();
  // Revue K (défaut n° 2) : une restauration à la fois (verrou synchrone posé avant la confirmation).
  const restauration = useActionUnique();
  const parametres = useParametres();

  if (depot === undefined) return <Squelette lignes={5} libelle="Chargement du dépôt…" />;
  if (depot === null) {
    return (
      <>
        <EnTetePage titre="Dépôt introuvable" retour={{ vers: chemins.depots, libelle: 'Dépôts' }} />
        <EtatVide titre="Ce dépôt n’existe pas ou plus" message="Il a peut-être été supprimé définitivement. Retournez à la liste pour retrouver vos dépôts." />
      </>
    );
  }

  const dansCorbeille = depot.supprimeLe !== null;
  const modifiable = !dansCorbeille && depot.statut === 'valide';

  // D-19 : un dépôt qui réduit la balance, daté d'avant une clôture, change l'ouverture des journées clôturées suivantes.
  const compte = depot.statut === 'valide' && (parametres?.depotsReduisentBalance ?? true);

  function restaurer() {
    if (!depot) return;
    const cible = depot;
    void restauration.executer(async () => {
      try {
        if (compte && !(await confirmationAnterieure.confirmer([cible.jour]))) return;
        await restaurerDepot(cible.id, { versionAttendue: cible.version });
        toast.succes('Dépôt restauré');
      } catch (e) {
        toast.erreur(messageErreur(e));
      }
    });
  }

  if (edition) {
    return (
      <>
        <EnTetePage titre="Modifier le dépôt" retour={{ vers: chemins.depot(depot.id), libelle: 'Retour au dépôt' }} />
        <div className="max-w-3xl">
          <FormulaireDepot depot={depot} onTermine={() => setEdition(false)} onAnnuler={() => setEdition(false)} />
        </div>
      </>
    );
  }

  return (
    <>
      <EnTetePage
        titre={`Dépôt de ${formaterMontant(depot.montantCentimes, depot.devise)}`}
        description={`${formaterDateHeure(depot.dateHeure)} · ${depot.repartition.map((l) => LIBELLES_OPERATEUR[l.operateur]).join(', ')}`}
        retour={{ vers: chemins.depots, libelle: 'Dépôts' }}
        actions={
          <>
            {modifiable ? <Bouton onClick={() => setEdition(true)}>Modifier</Bouton> : null}
            {modifiable ? <Bouton onClick={() => setDialogue('annuler')}>Annuler le dépôt</Bouton> : null}
            {dansCorbeille ? (
              <Bouton variante="principal" onClick={restaurer} chargement={restauration.enCours}>
                Restaurer
              </Bouton>
            ) : (
              <Bouton variante="danger" onClick={() => setDialogue('supprimer')}>
                Supprimer
              </Bouton>
            )}
          </>
        }
      />

      {dansCorbeille ? (
        <p role="status" className="mb-4 rounded-champ border border-attention bg-attention-fond px-3 py-2 text-attention">
          Ce dépôt est dans la corbeille : il ne compte plus. Restaurez-le pour le retrouver dans la liste.
        </p>
      ) : null}
      {depot.statut === 'annule' && !dansCorbeille ? (
        <p role="status" className="mb-4 rounded-champ border border-trait bg-surface-2 px-3 py-2">
          Ce dépôt est annulé : il reste visible mais ne compte plus dans la comparaison.
        </p>
      ) : null}

      <div className="flex max-w-3xl flex-col gap-5">
        <Fiche depot={depot} />
        <Carte titre="Justificatif">
          {depot.pieceJointeId ? <PieceJointeVue pieceJointeId={depot.pieceJointeId} /> : <p className="text-encre-douce">Aucun justificatif joint.</p>}
        </Carte>
        <Carte titre="Historique">
          <Historique depotId={depot.id} />
        </Carte>
      </div>

      <ConfirmerDialogue
        ouvert={dialogue === 'annuler'}
        onFermer={() => setDialogue(null)}
        titre="Annuler ce dépôt ?"
        message={
          <>
            <p>Il restera visible dans la liste mais ne comptera plus dans la comparaison avec les mouvements attendus.</p>
            {compte ? <AvertissementJoursClotures jours={[depot.jour]} /> : null}
          </>
        }
        libelleConfirmer="Annuler le dépôt"
        justification={{ libelle: 'Motif de l’annulation', minimum: LONGUEUR_MIN_MOTIF }}
        onConfirmer={async (motif) => {
          await annulerDepot(depot.id, motif, { versionAttendue: depot.version });
          toast.succes('Dépôt annulé');
        }}
      />
      <ConfirmerDialogue
        ouvert={dialogue === 'supprimer'}
        onFermer={() => setDialogue(null)}
        titre="Supprimer ce dépôt ?"
        message={
          <>
            <p>Il sera placé dans la corbeille. Vous pourrez le restaurer à tout moment.</p>
            {compte ? <AvertissementJoursClotures jours={[depot.jour]} /> : null}
          </>
        }
        libelleConfirmer="Supprimer"
        onConfirmer={async () => {
          await supprimerDepot(depot.id, { versionAttendue: depot.version });
          toast.succes('Dépôt supprimé', { action: { libelle: 'Voir la corbeille', onClick: () => void naviguer(chemins.corbeille) } });
          void naviguer(chemins.depots);
        }}
      />
      {confirmationAnterieure.dialogue}
    </>
  );
}
