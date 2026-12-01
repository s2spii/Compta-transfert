/**
 * Détail d'une opération : lecture complète, actions (valider, annuler, supprimer, restaurer),
 * modification avec détection de conflit, historique issu du journal d'audit.
 */
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { chemins } from '@/chemins';
import { formaterDateHeure, formaterJour } from '@/domaine/dates';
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
import { useBrouillonFormulaire } from '@/ui/hooks';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { EnTetePage } from '@/ui/Navigation';
import { useToast } from '@/ui/Toasts';
import { useActionsOperation } from './ActionsOperation';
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
          </span>
        }
        actions={
          edition ? null : (
            <>
              {modifiable ? <Bouton onClick={() => setEdition(true)}>Modifier</Bouton> : null}
              {!enCorbeille && op.statut === 'brouillon' ? (
                <Bouton variante="principal" onClick={() => void actions.valider(op)}>
                  Valider
                </Bouton>
              ) : null}
              {!enCorbeille && op.statut !== 'annulee' ? <Bouton onClick={() => actions.demanderAnnulation(op)}>Annuler l’opération</Bouton> : null}
              {enCorbeille ? (
                <Bouton variante="principal" onClick={() => void actions.restaurer(op)}>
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
  const [versionAttendue] = useState(op.version);
  const brouillon = useBrouillonFormulaire<EtatOperation>(`operation-${op.id}`, etatDepuisOperation(op));
  const [erreurs, setErreurs] = useState<ErreursOperation>({});
  const [erreurGlobale, setErreurGlobale] = useState<{ message: string; jour?: string } | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [termine, setTermine] = useState(false);

  async function enregistrer() {
    const r = construireSaisie(brouillon.valeur, { edition: true });
    if (!r.ok) {
      setErreurs(r.erreurs);
      return;
    }
    setErreurs({});
    setErreurGlobale(null);
    setEnCours(true);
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
    } finally {
      setEnCours(false);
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
          <Bouton type="submit" variante="principal" chargement={enCours}>
            Enregistrer les modifications
          </Bouton>
          <Bouton
            onClick={() => {
              brouillon.effacer();
              setTermine(true);
              onTermine();
            }}
            disabled={enCours}
          >
            Annuler la modification
          </Bouton>
        </div>
      </Carte>
      <DialogueQuitter modifie={brouillon.modifie && !termine} />
    </form>
  );
}
