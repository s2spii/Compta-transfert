/**
 * Détail d'une opération : lecture complète, actions (valider, annuler, supprimer, restaurer),
 * modification avec détection de conflit, historique issu du journal d'audit.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { chemins } from '@/chemins';
import { formaterDateHeure, formaterJour, jourLocal } from '@/domaine/dates';
import { LIBELLES_TYPE } from '@/domaine/operateurs';
import type { Operation } from '@/domaine/types';
import { ErreurConflitVersion, ErreurJourneeCloturee, ErreurValidation, messageErreur } from '@/donnees/erreurs';
import { useOperation, useParametres } from '@/donnees/hooks';
import { modifierOperation } from '@/donnees/operations';
import { BadgeOperateur, BadgeStatut } from '@/ui/Badge';
import { Bouton, LienBouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { EtatVide, Squelette } from '@/ui/Etats';
import { DialogueQuitter } from '@/ui/DialogueQuitter';
import { purgerBrouillons, useBrouillonFormulaire } from '@/ui/hooks';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { EnTetePage } from '@/ui/Navigation';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { useActionsOperation } from './ActionsOperation';
import { useConfirmationEcritureAnterieure } from '../Journee/ConfirmationAnterieure';
import { BadgeDoublon } from './BadgeDoublon';
import { ChampsOperation } from './ChampsOperation';
import { construireSaisie, etatDepuisOperation, type ErreursOperation, type EtatOperation } from './formulaire';
import { HistoriqueOperation } from './HistoriqueOperation';

export default function PageDetailOperation() {
  const { id } = useParams();
  const operation = useOperation(id);
  if (operation === undefined) return <Squelette lignes={6} />;
  if (operation === null)
    return (
      <>
        <EnTetePage titre="Opération introuvable" retour={{ vers: chemins.operations, libelle: 'Opérations' }} />
        <EtatVide
          titre="Cette opération n’existe pas"
          message="Elle a peut-être été supprimée définitivement, ou le lien est incorrect."
          action={<LienBouton to={chemins.operations}>Voir les opérations</LienBouton>}
        />
      </>
    );
  return <DetailOperation operation={operation} />;
}

function Ligne({ libelle, children }: { libelle: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:grid sm:grid-cols-[11rem_1fr] sm:gap-4">
      <dt className="text-encre-douce">{libelle}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function DetailOperation({ operation: op }: { operation: Operation }) {
  const naviguer = useNavigate();
  const actions = useActionsOperation({ apresSuppression: () => void naviguer(chemins.operations) });
  const [edition, setEdition] = useState(false);

  const enCorbeille = op.supprimeLe !== null;
  const modifiable = !enCorbeille && op.statut !== 'annulee';
  const titre = `${LIBELLES_TYPE[op.type]} du ${formaterDateHeure(op.dateHeure)}`;

  return (
    <>
      <EnTetePage
        titre={titre}
        retour={{ vers: chemins.operations, libelle: 'Opérations' }}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <BadgeOperateur operateur={op.operateur} format="long" />
            <BadgeStatut entite="operation" statut={op.statut} />
            {enCorbeille ? <span className="rounded-full bg-critique-fond px-2 text-sm text-critique">Dans la corbeille</span> : null}
            {op.doublonPotentielDe ? <BadgeDoublon id={op.doublonPotentielDe} /> : null}
          </span>
        }
        actions={
          edition ? null : (
            <>
              {modifiable ? <Bouton onClick={() => setEdition(true)}>Modifier</Bouton> : null}
              {!enCorbeille && op.statut === 'brouillon' ? (
                <Bouton variante="principal" onClick={() => void actions.valider(op)} chargement={actions.idEnCours === op.id} disabled={actions.enCours}>
                  Valider
                </Bouton>
              ) : null}
              {!enCorbeille && op.statut !== 'annulee' ? <Bouton onClick={() => actions.demanderAnnulation(op)}>Annuler l’opération</Bouton> : null}
              {enCorbeille ? (
                <Bouton variante="principal" onClick={() => void actions.restaurer(op)} chargement={actions.idEnCours === op.id} disabled={actions.enCours}>
                  Restaurer
                </Bouton>
              ) : (
                <Bouton variante="danger" onClick={() => actions.demanderSuppression(op)}>
                  Supprimer
                </Bouton>
              )}
            </>
          )
        }
      />

      {enCorbeille ? (
        <p role="status" className="mb-4 rounded-carte border border-trait-fort bg-attention-fond p-3">
          Supprimée le {formaterDateHeure(op.supprimeLe ?? '')}
          {op.supprimePar ? ` par ${op.supprimePar}` : ''}. Elle ne compte plus dans les balances ; restaurez-la pour la retrouver.
        </p>
      ) : null}

      <div className="flex flex-col gap-4">
        {edition ? (
          <EditionOperation operation={op} onTermine={() => setEdition(false)} />
        ) : (
          <Carte titre="Informations" registre>
            <dl className="flex flex-col gap-3">
              <Ligne libelle="Montant">
                <MontantAffiche centimes={op.montantCentimes} devise={op.devise} taille="lg" ton="neutre" />
              </Ligne>
              <Ligne libelle="Date et heure">
                <span className="chiffres">{formaterDateHeure(op.dateHeure)}</span>
              </Ligne>
              <Ligne libelle="Journée">
                <Link to={chemins.journee(op.jour)} className="font-semibold text-bic hover:underline">
                  {formaterJour(op.jour, 'complet')}
                </Link>
              </Ligne>
              <Ligne libelle="Frais">
                <MontantAffiche centimes={op.fraisCentimes} devise={op.devise} ton="neutre" />
              </Ligne>
              <Ligne libelle="Commission">
                <MontantAffiche centimes={op.commissionCentimes} devise={op.devise} ton="neutre" />
              </Ligne>
              <Ligne libelle="MTCN">{op.mtcn ? <span className="chiffres">{op.mtcn}</span> : '—'}</Ligne>
              <Ligne libelle="Référence">{op.reference ? <span className="chiffres">{op.reference}</span> : '—'}</Ligne>
              <Ligne libelle="Client">{op.client ?? '—'}</Ligne>
              <Ligne libelle="Commentaire">{op.commentaire ? <span className="whitespace-pre-wrap">{op.commentaire}</span> : '—'}</Ligne>
              {op.statut === 'annulee' ? <Ligne libelle="Motif d’annulation">{op.motifAnnulation ?? '—'}</Ligne> : null}
              {op.importId ? (
                <Ligne libelle="Import CSV">
                  <span className="flex flex-wrap gap-x-4">
                    <Link to={`${chemins.operations}?import=${encodeURIComponent(op.importId)}&corbeille=inclure`} className="font-semibold text-bic hover:underline">
                      Voir les opérations du lot
                    </Link>
                    <Link to={chemins.imports} className="font-semibold text-bic hover:underline">
                      Écran des imports
                    </Link>
                    {op.ligneImport ? <span className="text-encre-douce">ligne {op.ligneImport}</span> : null}
                  </span>
                </Ligne>
              ) : null}
              <Ligne libelle="Créée">
                <span className="chiffres">{formaterDateHeure(op.creeLe)}</span> par {op.creePar}
              </Ligne>
              <Ligne libelle="Dernière modification">
                <span className="chiffres">{formaterDateHeure(op.modifieLe)}</span> par {op.modifiePar}
              </Ligne>
            </dl>
          </Carte>
        )}
        <HistoriqueOperation operationId={op.id} />
      </div>
      {actions.dialogues}
    </>
  );
}

function EditionOperation({ operation: op, onTermine }: { operation: Operation; onTermine: () => void }) {
  const toast = useToast();
  const parametres = useParametres();
  // Version au moment où l'édition commence : toute modification concurrente ensuite est détectée.
  // Revue #7 : le brouillon est lié à CETTE version. Un brouillon abandonné sur une version
  // antérieure n'est jamais réappliqué (il écraserait sans conflit les modifications intermédiaires).
  const [versionAttendue] = useState(op.version);
  const [cleBrouillon] = useState(() => `operation-${op.id}-v${op.version}`);
  const brouillon = useBrouillonFormulaire<EtatOperation>(cleBrouillon, etatDepuisOperation(op));
  useEffect(() => {
    // Brouillons périmés (autres versions, ancienne clé sans version) : retirés du stockage local.
    purgerBrouillons(`operation-${op.id}`, cleBrouillon);
  }, [op.id, cleBrouillon]);
  const [erreurs, setErreurs] = useState<ErreursOperation>({});
  const [erreurGlobale, setErreurGlobale] = useState<{ message: string; jour?: string } | null>(null);
  const [termine, setTermine] = useState(false);
  const confirmationAnterieure = useConfirmationEcritureAnterieure();
  // Revue K (défaut n° 2) : verrou synchrone posé AVANT la confirmation D-19 (lecture asynchrone).
  const action = useActionUnique();

  function enregistrer() {
    return action.executer(enregistrerUneFois);
  }

  async function enregistrerUneFois() {
    if (termine) return;
    const r = construireSaisie(brouillon.valeur, { edition: true });
    if (!r.ok) {
      setErreurs(r.erreurs);
      return;
    }
    setErreurs({});
    setErreurGlobale(null);
    // D-19 : seule une modification qui change la balance d'une opération validée demande confirmation
    // (un commentaire corrigé ne change l'ouverture d'aucune journée).
    const s = r.saisie;
    const impacteBalance =
      op.statut === 'validee' &&
      (jourLocal(s.dateHeure) !== op.jour ||
        s.operateur !== op.operateur ||
        s.type !== op.type ||
        s.montantCentimes !== op.montantCentimes ||
        (s.fraisCentimes ?? 0) !== op.fraisCentimes ||
        (s.commissionCentimes ?? 0) !== op.commissionCentimes ||
        (s.devise ?? op.devise) !== op.devise);
    if (impacteBalance && !(await confirmationAnterieure.confirmer([op.jour, jourLocal(s.dateHeure)]))) return;
    try {
      await modifierOperation(op.id, r.saisie, { versionAttendue });
      toast.succes('Opération modifiée');
      brouillon.effacer();
      setTermine(true);
      onTermine();
    } catch (e) {
      if (e instanceof ErreurValidation) setErreurs(e.parChamp());
      else if (e instanceof ErreurJourneeCloturee) setErreurGlobale({ message: e.message, jour: e.jour });
      else if (e instanceof ErreurConflitVersion) setErreurGlobale({ message: `${e.message} Annulez la modification pour recharger la version à jour.` });
      else setErreurGlobale({ message: messageErreur(e) });
    }
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void enregistrer();
      }}
    >
      <Carte titre="Modifier l’opération" registre>
        {brouillon.restaure && brouillon.modifie ? (
          <div role="status" aria-label="Brouillon restauré" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-bouton border border-trait bg-bic-clair p-3 text-bic">
            <p>
              Vos modifications non enregistrées{brouillon.restaureLe ? ` du ${formaterDateHeure(brouillon.restaureLe)}` : ''} ont été retrouvées. Vérifiez-les avant
              d’enregistrer.
            </p>
            <Bouton variante="discret" onClick={() => brouillon.effacer()}>
              Repartir de la version enregistrée
            </Bouton>
          </div>
        ) : null}
        {erreurGlobale ? (
          <div role="alert" className="mb-4 rounded-bouton border-2 border-critique bg-critique-fond p-3">
            <p className="font-semibold text-critique">{erreurGlobale.message}</p>
            {erreurGlobale.jour ? (
              <Link to={chemins.journee(erreurGlobale.jour)} className="font-semibold text-bic hover:underline">
                Ouvrir la journée pour la rouvrir
              </Link>
            ) : null}
          </div>
        ) : null}
        <ChampsOperation valeur={brouillon.valeur} setValeur={brouillon.setValeur} erreurs={erreurs} deviseParDefaut={parametres?.deviseParDefaut ?? 'EUR'} edition />
        <div className="mt-6 flex flex-col gap-2 sm:flex-row">
          <Bouton type="submit" variante="principal" chargement={action.enCours} disabled={termine}>
            Enregistrer les modifications
          </Bouton>
          <Bouton
            onClick={() => {
              brouillon.effacer();
              setTermine(true);
              onTermine();
            }}
            disabled={action.enCours}
          >
            Annuler la modification
          </Bouton>
        </div>
      </Carte>
      <DialogueQuitter modifie={brouillon.modifie && !termine} />
      {confirmationAnterieure.dialogue}
    </form>
  );
}
