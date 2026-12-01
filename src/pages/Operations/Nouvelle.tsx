/**
 * Saisie d'une opération : opérateur, type, montant — puis Entrée. Le reste est replié dans
 * « Plus de détails ». Brouillon automatique, détection de doublons, garde de sortie.
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { chemins } from '@/chemins';
import { aujourdhui, dateHeureLocaleVersIso, estJourValide, formaterDateHeure, formaterJour, jourLocal } from '@/domaine/dates';
import { estOperateur, LIBELLES_OPERATEUR, LIBELLES_TYPE } from '@/domaine/operateurs';
import type { SaisieOperation } from '@/domaine/schemas';
import { TYPES_OPERATION, type Operation } from '@/domaine/types';
import { ErreurJourneeCloturee, ErreurValidation, messageErreur } from '@/donnees/erreurs';
import { useParametres } from '@/donnees/hooks';
import { creerOperation, trouverDoublonsPotentiels } from '@/donnees/operations';
import { useActionUnique } from '@/ui/actionUnique';
import { BadgeStatut } from '@/ui/Badge';
import { Bouton, LienBouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { Dialogue } from '@/ui/Dialogue';
import { DialogueQuitter } from '@/ui/DialogueQuitter';
import { useBrouillonFormulaire } from '@/ui/hooks';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { EnTetePage } from '@/ui/Navigation';
import { useToast } from '@/ui/Toasts';
import { useConfirmationEcritureAnterieure } from '../Journee/ConfirmationAnterieure';
import { ChampsOperation } from './ChampsOperation';
import { construireSaisie, ETAT_VIDE, type ErreursOperation, type EtatOperation } from './formulaire';

/** État initial pré-rempli par l'URL (`?operateur=WU&type=ENVOI&jour=2026-12-01`). */
function etatDepuisUrl(params: URLSearchParams): EtatOperation {
  const operateur = (params.get('operateur') ?? '').toUpperCase();
  const type = (params.get('type') ?? '').toUpperCase();
  const jour = params.get('jour') ?? '';
  return {
    ...ETAT_VIDE,
    operateur: estOperateur(operateur) ? operateur : '',
    type: (TYPES_OPERATION as readonly string[]).includes(type) ? (type as EtatOperation['type']) : '',
    // Un autre jour que le jour courant : midi par défaut, modifiable dans les détails.
    dateHeure: estJourValide(jour) && jour !== aujourdhui() ? dateHeureLocaleVersIso(jour, '12:00') : null,
  };
}

interface DoublonsDetectes {
  autre: boolean;
  saisie: SaisieOperation;
  niveau: 'fort' | 'probable';
  existants: Operation[];
}

export default function PageNouvelleOperation() {
  const [params] = useSearchParams();
  const naviguer = useNavigate();
  const toast = useToast();
  const parametres = useParametres();
  const cle = params.size > 0 ? `operation-nouvelle:${params.toString()}` : 'operation-nouvelle';
  const brouillon = useBrouillonFormulaire<EtatOperation>(cle, etatDepuisUrl(params));
  const { valeur, setValeur } = brouillon;

  const [erreurs, setErreurs] = useState<ErreursOperation>({});
  // Revue K (défaut n° 2) : un seul enregistrement à la fois (verrou synchrone, double clic).
  const action = useActionUnique();
  const [doublons, setDoublons] = useState<DoublonsDetectes | null>(null);
  const [jourCloture, setJourCloture] = useState<ErreurJourneeCloturee | null>(null);
  const [declencheurFocus, setDeclencheurFocus] = useState(0);
  const [destination, setDestination] = useState<string | null>(null);
  const formulaire = useRef<HTMLFormElement>(null);
  const confirmationAnterieure = useConfirmationEcritureAnterieure();

  // Navigation après enregistrement : une fois le brouillon effacé (rendu sans modification),
  // pour que la garde de sortie ne se déclenche pas.
  useEffect(() => {
    if (destination) void naviguer(destination);
  }, [destination, naviguer]);

  // Focus sur le premier champ en erreur.
  useEffect(() => {
    if (Object.keys(erreurs).length > 0) formulaire.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [erreurs]);

  function apresEnregistrement(op: Operation, autre: boolean) {
    toast.succes('Opération enregistrée', { action: { libelle: 'Voir', onClick: () => void naviguer(chemins.operation(op.id)) } });
    setJourCloture(null);
    setErreurs({});
    const { operateur, type, dateHeure } = valeur;
    brouillon.effacer();
    if (autre) {
      // Conserve opérateur, type et date choisie ; vide le reste.
      setValeur({ ...ETAT_VIDE, operateur, type, dateHeure });
      setDeclencheurFocus((n) => n + 1);
    } else {
      setDestination(params.get('jour') ? chemins.journee(params.get('jour') ?? '') : chemins.operations);
    }
  }

  async function ecrire(saisie: SaisieOperation, autre: boolean) {
    try {
      // D-19 : un brouillon ne compte pas ; une opération validée datée d'avant une clôture la change.
      if (saisie.statut !== 'brouillon' && !(await confirmationAnterieure.confirmer([jourLocal(saisie.dateHeure)]))) return;
      apresEnregistrement(await creerOperation(saisie), autre);
    } catch (e) {
      if (e instanceof ErreurJourneeCloturee) setJourCloture(e);
      else if (e instanceof ErreurValidation) setErreurs(e.parChamp());
      else toast.erreur(messageErreur(e));
    }
  }

  function enregistrer(autre: boolean) {
    return action.executer(async () => {
      const resultat = construireSaisie(valeur);
      if (!resultat.ok) {
        setErreurs(resultat.erreurs);
        return;
      }
      setErreurs({});
      try {
        const d = await trouverDoublonsPotentiels(resultat.saisie);
        if (d.niveau) {
          setDoublons({ autre, saisie: resultat.saisie, niveau: d.niveau, existants: d.niveau === 'fort' ? d.forts : d.probables });
          return;
        }
        await ecrire(resultat.saisie, autre);
      } catch (e) {
        toast.erreur(messageErreur(e));
      }
    }, autre ? 'autre' : 'simple');
  }

  function enregistrerQuandMeme() {
    if (!doublons) return;
    const { saisie, autre } = doublons;
    setDoublons(null);
    void action.executer(() => ecrire(saisie, autre), autre ? 'autre' : 'simple');
  }

  return (
    <>
      <EnTetePage
        titre="Nouvelle opération"
        description="Opérateur, type, montant : le reste est facultatif."
        retour={{ vers: chemins.operations, libelle: 'Opérations' }}
      />

      {brouillon.restaure && brouillon.modifie ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-carte border border-trait bg-bic-clair p-3" role="status">
          <p>Votre saisie interrompue a été reprise.</p>
          <Bouton
            onClick={() => {
              brouillon.effacer();
              setErreurs({});
            }}
          >
            Repartir de zéro
          </Bouton>
        </div>
      ) : null}

      {jourCloture ? (
        <div role="alert" className="mb-4 flex flex-col gap-3 rounded-carte border-2 border-critique bg-critique-fond p-4">
          <p className="font-semibold text-critique">{jourCloture.message}</p>
          <p>Rouvrez la journée depuis son écran, ou changez la date de l’opération dans « Plus de détails ».</p>
          <div>
            <LienBouton to={chemins.journee(jourCloture.jour)}>Ouvrir la journée du {formaterJour(jourCloture.jour, 'court')}</LienBouton>
          </div>
        </div>
      ) : null}

      <form
        ref={formulaire}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void enregistrer(false);
        }}
      >
        <Carte registre className="max-w-2xl">
          <ChampsOperation
            valeur={valeur}
            setValeur={setValeur}
            erreurs={erreurs}
            deviseParDefaut={parametres?.deviseParDefaut ?? 'EUR'}
            focusMontant
            declencheurFocus={declencheurFocus}
          />
          <div className="mt-6 flex flex-col gap-2 sm:flex-row">
            <Bouton type="submit" variante="principal" taille="grand" chargement={action.cle === 'simple'} disabled={action.enCours} className="sm:flex-1">
              Enregistrer
            </Bouton>
            <Bouton taille="grand" onClick={() => void enregistrer(true)} chargement={action.cle === 'autre'} disabled={action.enCours} className="sm:flex-1">
              Enregistrer et saisir une autre
            </Bouton>
          </div>
        </Carte>
      </form>

      <DialogueQuitter modifie={brouillon.modifie && destination === null} />

      <Dialogue
        ouvert={doublons !== null}
        onFermer={() => setDoublons(null)}
        titre={doublons?.niveau === 'fort' ? 'Doublon quasi certain' : 'Doublon possible'}
        description={
          doublons?.niveau === 'fort'
            ? 'Une opération existante a le même opérateur et la même référence ou le même MTCN.'
            : 'Une opération existante a le même opérateur, le même type et le même montant, à quelques minutes près.'
        }
        taille="large"
        actions={
          <>
            <Bouton onClick={() => setDoublons(null)} data-action-principale>
              Annuler
            </Bouton>
            <Bouton variante={doublons?.niveau === 'fort' ? 'danger' : 'principal'} onClick={enregistrerQuandMeme}>
              Enregistrer quand même
            </Bouton>
          </>
        }
      >
        <ul className="flex flex-col gap-2">
          {doublons?.existants.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 rounded-bouton border border-trait p-3">
              <div>
                <Link to={chemins.operation(o.id)} target="_blank" rel="noreferrer" className="font-semibold text-bic hover:underline">
                  {LIBELLES_OPERATEUR[o.operateur]} — {LIBELLES_TYPE[o.type]}
                </Link>
                <p className="chiffres text-sm text-encre-douce">
                  {formaterDateHeure(o.dateHeure)}
                  {o.mtcn ? ` · MTCN ${o.mtcn}` : o.reference ? ` · Réf. ${o.reference}` : ''}
                </p>
              </div>
              <span className="flex items-center gap-2">
                <MontantAffiche centimes={o.montantCentimes} devise={o.devise} ton="neutre" />
                <BadgeStatut entite="operation" statut={o.statut} />
              </span>
            </li>
          ))}
        </ul>
      </Dialogue>
      {confirmationAnterieure.dialogue}
    </>
  );
}
