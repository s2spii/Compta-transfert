/**
 * Formulaire de dépôt en banque, partagé par la saisie (`/depots/nouveau`) et la modification
 * (`/depots/:id`). Répartition entre opérateurs, compte masqué, justificatif facultatif.
 */
import { clsx } from 'clsx';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { chemins } from '@/chemins';
import { aujourdhui, dateHeureLocaleVersIso, estJourValide, formaterJour, jourLocal, maintenantIso, type Jour } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR, masquerCompte, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import type { SaisieDepot } from '@/domaine/schemas';
import { nettoyerTexte } from '@/domaine/texte';
import type { Depot, Operateur } from '@/domaine/types';
import { creerDepot, modifierDepot, type ModificationsDepot } from '@/donnees/depots';
import { ErreurJourneeCloturee, ErreurValidation, messageErreur } from '@/donnees/erreurs';
import { useJournee, useParametres, usePieceJointe } from '@/donnees/hooks';
import { useActionUnique } from '@/ui/actionUnique';
import { Bouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { ChampTexte, ZoneTexte } from '@/ui/Champ';
import { ChampMontant } from '@/ui/ChampMontant';
import { DialogueQuitter } from '@/ui/DialogueQuitter';
import { SelecteurDateHeure } from '@/ui/SelecteurDate';
import { useToast } from '@/ui/Toasts';
import { purgerBrouillons, useBrouillonFormulaire } from '@/ui/hooks';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { useConfirmationEcritureAnterieure } from '../Journee/ConfirmationAnterieure';
import { ChampPieceJointe } from './PieceJointe';
import {
  erreurRepartition,
  lignesRepartition,
  partsDepuisRepartition,
  partsVides,
  resteARepartir,
  type PartsSaisies,
} from './outils';

interface EtatFormulaire {
  dateHeure: string | null;
  montantCentimes: number | null;
  mode: 'unique' | 'multiple';
  operateur: Operateur;
  parts: PartsSaisies;
  reference: string;
  banque: string;
  commentaire: string;
}

function etatInitial(depot: Depot | undefined, jour: Jour | undefined): EtatFormulaire {
  if (depot) {
    const unique = depot.repartition.length === 1 ? depot.repartition[0] : undefined;
    return {
      dateHeure: depot.dateHeure,
      montantCentimes: depot.montantCentimes,
      mode: unique ? 'unique' : 'multiple',
      operateur: unique?.operateur ?? 'WU',
      parts: partsDepuisRepartition(depot.repartition),
      reference: depot.reference ?? '',
      banque: depot.banque ?? '',
      commentaire: depot.commentaire ?? '',
    };
  }
  const jourValide = jour && estJourValide(jour) ? jour : undefined;
  const dateHeure = jourValide && jourValide !== aujourdhui() ? dateHeureLocaleVersIso(jourValide, '12:00') : maintenantIso();
  return { dateHeure, montantCentimes: null, mode: 'unique', operateur: 'WU', parts: partsVides(), reference: '', banque: '', commentaire: '' };
}

export interface ProprietesFormulaireDepot {
  /** Dépôt à modifier ; absent pour une nouvelle saisie. */
  depot?: Depot;
  /** Jour de pré-remplissage (`?jour=`). */
  jour?: Jour | undefined;
  /** Appelé après un enregistrement réussi (modification). Par défaut : retour à la liste. */
  onTermine?: () => void;
  onAnnuler?: () => void;
}

export function FormulaireDepot({ depot, jour, onTermine, onAnnuler }: ProprietesFormulaireDepot) {
  const modification = depot !== undefined;
  // Revue #7 : version (et clé de brouillon) FIGÉES à l'ouverture du formulaire. Le dépôt reçu est
  // relu en direct : lire `depot.version` à l'enregistrement accepterait d'écraser, sans conflit,
  // une modification faite entre-temps dans un autre onglet.
  const [versionAttendue] = useState(depot?.version);
  const [cleBrouillon] = useState(() => (depot ? `depot-${depot.id}-v${depot.version}` : 'depot-nouveau'));
  const brouillon = useBrouillonFormulaire<EtatFormulaire>(cleBrouillon, etatInitial(depot, jour));
  const idDepot = depot?.id;
  useEffect(() => {
    if (idDepot !== undefined) purgerBrouillons(`depot-${idDepot}-`, cleBrouillon);
  }, [idDepot, cleBrouillon]);
  const { valeur: v, setValeur } = brouillon;
  const toast = useToast();
  const naviguer = useNavigate();
  const parametres = useParametres();
  const devise = depot?.devise ?? parametres?.deviseParDefaut ?? 'EUR';

  // Le numéro de compte n'est volontairement PAS dans le brouillon (localStorage) : il reste en mémoire.
  const [compte, setCompte] = useState(depot?.compteMasque ?? '');
  const [fichier, setFichier] = useState<File | null>(null);
  const [retirerExistant, setRetirerExistant] = useState(false);
  const [erreurs, setErreurs] = useState<Record<string, string>>({});
  const [erreurGlobale, setErreurGlobale] = useState<string | undefined>();
  // Revue K (défaut n° 2) : verrou synchrone posé avant la confirmation D-19 (lecture asynchrone).
  const action = useActionUnique();
  const [termine, setTermine] = useState(false);
  const [tentative, setTentative] = useState(false);

  const pjExistante = usePieceJointe(depot?.pieceJointeId);
  const confirmationAnterieure = useConfirmationEcritureAnterieure();
  const jourSaisi = v.dateHeure ? jourLocal(v.dateHeure) : '';
  const journee = useJournee(jourSaisi || aujourdhui());
  const clotureee = jourSaisi !== '' && journee?.statut === 'cloturee';

  useEffect(() => {
    if (!termine) return;
    if (onTermine) onTermine();
    else void naviguer(chemins.depots);
  }, [termine, onTermine, naviguer]);

  const maj = (modifs: Partial<EtatFormulaire>) => setValeur((e) => ({ ...e, ...modifs }));
  const reste = resteARepartir(v.montantCentimes, v.parts);
  const erreurRepart = v.mode === 'multiple' ? erreurRepartition(v.montantCentimes, v.parts, devise) : undefined;

  function enregistrer(e: React.FormEvent) {
    e.preventDefault();
    void action.executer(enregistrerUneFois);
  }

  async function enregistrerUneFois() {
    if (termine) return;
    setTentative(true);
    setErreurGlobale(undefined);
    const locales: Record<string, string> = {};
    if (!v.dateHeure) locales.dateHeure = 'Indiquez la date et l’heure du dépôt.';
    if (v.montantCentimes === null || v.montantCentimes <= 0) locales.montantCentimes = 'Indiquez le montant déposé.';
    if (v.mode === 'multiple' && erreurRepart) locales.repartition = erreurRepart;
    setErreurs(locales);
    if (Object.keys(locales).length > 0 || !v.dateHeure || v.montantCentimes === null) return;

    const repartition = v.mode === 'unique' ? [{ operateur: v.operateur, montantCentimes: v.montantCentimes }] : lignesRepartition(v.parts);
    // Le repository masque aussi le compte, mais on ne lui transmet que la forme masquée.
    const masque = masquerCompte(compte);

    // D-19 : un dépôt qui réduit la balance, daté d'avant une journée clôturée, change son ouverture.
    const nouveauJour = jourLocal(v.dateHeure);
    const impacteBalance =
      (parametres?.depotsReduisentBalance ?? true) &&
      (!depot ||
        (depot.statut === 'valide' &&
          (depot.jour !== nouveauJour || depot.montantCentimes !== v.montantCentimes || JSON.stringify(depot.repartition) !== JSON.stringify(repartition))));
    if (impacteBalance && !(await confirmationAnterieure.confirmer(depot ? [depot.jour, nouveauJour] : [nouveauJour]))) return;

    try {
      if (depot) {
        // Un champ facultatif vidé est effacé explicitement (`null`), y compris le compte.
        const modifications: ModificationsDepot = {
          dateHeure: v.dateHeure,
          montantCentimes: v.montantCentimes,
          repartition,
          reference: nettoyerTexte(v.reference) ?? null,
          banque: nettoyerTexte(v.banque) ?? null,
          commentaire: nettoyerTexte(v.commentaire) ?? null,
          compteMasque: masque ?? null,
        };
        await modifierDepot(depot.id, modifications, {
          versionAttendue: versionAttendue ?? depot.version,
          ...(fichier ? { pieceJointe: fichier } : retirerExistant ? { pieceJointe: null } : {}),
        });
        toast.succes('Dépôt modifié');
      } else {
        const saisie: SaisieDepot = {
          dateHeure: v.dateHeure,
          montantCentimes: v.montantCentimes,
          repartition,
          reference: v.reference,
          banque: v.banque,
          commentaire: v.commentaire,
          ...(masque !== undefined ? { compteMasque: masque } : {}),
        };
        await creerDepot(saisie, fichier ? { pieceJointe: fichier } : {});
        toast.succes('Dépôt enregistré');
      }
      brouillon.effacer();
      setTermine(true);
    } catch (err) {
      if (err instanceof ErreurValidation) setErreurs(err.parChamp());
      setErreurGlobale(err instanceof ErreurJourneeCloturee ? err.message : messageErreur(err));
    }
  }

  return (
    <form onSubmit={enregistrer} noValidate className="flex flex-col gap-5">
      <DialogueQuitter modifie={brouillon.modifie && !termine} />
      {confirmationAnterieure.dialogue}

      {brouillon.restaure && !modification ? (
        <p className="rounded-champ border border-trait bg-bic-clair px-3 py-2 text-bic" role="status">
          Votre saisie précédente a été retrouvée. Le numéro de compte, lui, n’est jamais conservé en brouillon.
        </p>
      ) : null}
      {brouillon.restaure && brouillon.modifie && modification ? (
        <div role="status" aria-label="Brouillon restauré" className="flex flex-wrap items-center justify-between gap-2 rounded-champ border border-trait bg-bic-clair px-3 py-2 text-bic">
          <p>Vos modifications non enregistrées de ce dépôt ont été retrouvées. Vérifiez-les avant d’enregistrer.</p>
          <Bouton variante="discret" onClick={() => brouillon.effacer()}>
            Repartir de la version enregistrée
          </Bouton>
        </div>
      ) : null}

      {clotureee ? (
        <p role="alert" className="rounded-champ border border-critique bg-critique-fond px-3 py-2 font-semibold text-critique">
          La journée du {formaterJour(jourSaisi, 'court')} est clôturée : ce dépôt ne peut pas y être daté. Choisissez un autre jour ou rouvrez la journée.
        </p>
      ) : null}

      <Carte titre="Montant et date" registre>
        <div className="flex flex-col gap-4">
          <ChampMontant
            libelle="Montant déposé"
            taille="grand"
            obligatoire
            valeurCentimes={v.montantCentimes}
            onChange={(c) => maj({ montantCentimes: c })}
            erreur={erreurs.montantCentimes}
            symbole={devise === 'EUR' ? '€' : devise}
          />
          <SelecteurDateHeure
            libelle="Date et heure du dépôt"
            obligatoire
            valeurIso={v.dateHeure}
            onChange={(iso) => maj({ dateHeure: iso })}
            erreur={erreurs.dateHeure}
          />
        </div>
      </Carte>

      <Carte titre="Opérateur concerné">
        <div className="flex flex-col gap-4">
          <div role="group" aria-label="Mode de répartition" className="flex flex-wrap gap-2">
            <Bouton variante={v.mode === 'unique' ? 'principal' : 'secondaire'} aria-pressed={v.mode === 'unique'} onClick={() => maj({ mode: 'unique' })}>
              Un seul opérateur
            </Bouton>
            <Bouton variante={v.mode === 'multiple' ? 'principal' : 'secondaire'} aria-pressed={v.mode === 'multiple'} onClick={() => maj({ mode: 'multiple' })}>
              Répartir entre plusieurs opérateurs
            </Bouton>
          </div>

          {v.mode === 'unique' ? (
            <fieldset>
              <legend className="mb-2 font-semibold">Pour quel opérateur est ce dépôt ?</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {OPERATEURS_ORDONNES.map((op) => (
                  <label key={op} className="relative block cursor-pointer">
                    <input
                      type="radio"
                      name="operateur-depot"
                      value={op}
                      checked={v.operateur === op}
                      onChange={() => maj({ operateur: op })}
                      className="peer sr-only"
                    />
                    <span
                      className={clsx(
                        'flex min-h-14 items-center justify-center rounded-bouton border-2 border-trait-fort bg-surface px-4 text-lg font-bold',
                        'peer-checked:border-bic peer-checked:bg-bic-clair peer-checked:text-bic peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-bic',
                      )}
                    >
                      {LIBELLES_OPERATEUR[op]}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-1 font-semibold">Montant pour chaque opérateur</legend>
              {OPERATEURS_ORDONNES.map((op) => (
                <div key={op} className="flex flex-wrap items-end gap-2">
                  <ChampMontant
                    className="min-w-0 flex-1"
                    libelle={`${LIBELLES_OPERATEUR[op]}`}
                    valeurCentimes={v.parts[op]}
                    onChange={(c) => setValeur((e) => ({ ...e, parts: { ...e.parts, [op]: c } }))}
                    symbole={devise === 'EUR' ? '€' : devise}
                  />
                  <Bouton
                    variante="discret"
                    disabled={reste <= 0}
                    aria-label={`Mettre le reste à répartir sur ${LIBELLES_OPERATEUR[op]}`}
                    onClick={() => setValeur((e) => ({ ...e, parts: { ...e.parts, [op]: (e.parts[op] ?? 0) + resteARepartir(e.montantCentimes, e.parts) } }))}
                  >
                    Ajouter le reste
                  </Bouton>
                </div>
              ))}
              <div
                className={clsx(
                  'flex flex-wrap items-center justify-between gap-2 rounded-champ border px-3 py-2',
                  v.montantCentimes !== null && reste === 0 ? 'border-succes bg-succes-fond text-succes' : 'border-attention bg-attention-fond text-attention',
                )}
                role="status"
                aria-live="polite"
              >
                <span className="font-semibold">Reste à répartir</span>
                <MontantAffiche centimes={reste} devise={devise} ton="neutre" taille="lg" />
              </div>
              {tentative && erreurs.repartition ? (
                <p role="alert" className="text-sm font-semibold text-critique">
                  {erreurs.repartition}
                </p>
              ) : v.montantCentimes !== null && erreurRepart ? (
                <p className="text-sm text-encre-douce">{erreurRepart}</p>
              ) : null}
            </fieldset>
          )}
        </div>
      </Carte>

      <Carte titre="Détails bancaires">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <ChampTexte libelle="Référence du dépôt" value={v.reference} onChange={(e) => maj({ reference: e.target.value })} maxLength={100} autoComplete="off" />
          <ChampTexte libelle="Banque" value={v.banque} onChange={(e) => maj({ banque: e.target.value })} maxLength={100} autoComplete="off" />
          <ChampTexte
            className="sm:col-span-2"
            libelle="Compte"
            value={compte}
            onChange={(e) => setCompte(e.target.value)}
            onBlur={() => setCompte(masquerCompte(compte) ?? '')}
            erreur={erreurs.compteMasque}
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            aide="Vous pouvez saisir le numéro complet : seuls les 4 derniers caractères sont conservés (par exemple •••• 1234). Le numéro entier n’est jamais enregistré."
          />
          <ZoneTexte className="sm:col-span-2" libelle="Commentaire" value={v.commentaire} onChange={(e) => maj({ commentaire: e.target.value })} maxLength={2000} />
        </div>
      </Carte>

      <Carte>
        <ChampPieceJointe
          fichier={fichier}
          onChange={setFichier}
          existant={pjExistante ? { nom: pjExistante.nom, typeMime: pjExistante.typeMime, tailleOctets: pjExistante.tailleOctets } : null}
          retire={retirerExistant}
          onRetirer={setRetirerExistant}
        />
      </Carte>

      {erreurGlobale ? (
        <p role="alert" className="rounded-champ border border-critique bg-critique-fond px-3 py-2 font-semibold text-critique">
          {erreurGlobale}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Bouton type="submit" variante="principal" taille="grand" chargement={action.enCours} disabled={termine || clotureee || (v.mode === 'multiple' && v.montantCentimes !== null && erreurRepart !== undefined)}>
          {modification ? 'Enregistrer les modifications' : 'Enregistrer le dépôt'}
        </Bouton>
        <Bouton
          variante="discret"
          onClick={() => {
            brouillon.effacer();
            if (onAnnuler) onAnnuler();
            else void naviguer(chemins.depots);
          }}
        >
          Annuler
        </Bouton>
        {v.montantCentimes !== null ? (
          <span className="text-encre-douce">
            Total : <span className="chiffres font-semibold">{formaterMontant(v.montantCentimes, devise)}</span>
          </span>
        ) : null}
      </div>
    </form>
  );
}
