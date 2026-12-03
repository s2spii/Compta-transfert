/**
 * Export d'une sauvegarde : ZIP (recommandé) ou JSON, chiffrée ou non (mot de passe saisi deux
 * fois, indicateur de robustesse).
 *
 * Revue #19 : avec le sélecteur d'enregistrement du navigateur, la date de dernière sauvegarde
 * n'est mise à jour qu'après l'écriture réussie ; sans lui (téléchargement), l'utilisateur
 * confirme que le fichier a bien été enregistré avant qu'elle ne le soit.
 */
import { clsx } from 'clsx';
import { useState, type FormEvent } from 'react';
import { messageErreur } from '@/donnees/erreurs';
import {
  enregistrerSauvegardeEffectuee,
  exporterSauvegarde,
  messagePiecesTelechargementSeul,
  type FichierSauvegardeGenere,
  type FormatSauvegarde,
} from '@/sauvegarde/export';
import { evaluerRobustesse, LONGUEUR_MIN_MOT_DE_PASSE, type Robustesse } from '@/securite/robustesse';
import { Bouton } from '@/ui/Bouton';
import { CaseACocher, ChampTexte } from '@/ui/Champ';
import { Dialogue } from '@/ui/Dialogue';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { ChoixRadio } from './commun';

const COULEURS_ROBUSTESSE = ['bg-critique', 'bg-critique', 'bg-attention', 'bg-succes', 'bg-succes'] as const;

/** Barre et message de robustesse d'un mot de passe (réutilisé par la synchronisation). */
export function IndicateurRobustesse({ robustesse, vide, minimum = LONGUEUR_MIN_MOT_DE_PASSE }: { robustesse: Robustesse; vide: boolean; minimum?: number }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="grid grid-cols-4 gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={clsx('h-1.5 rounded-full', !vide && robustesse.score >= n ? COULEURS_ROBUSTESSE[robustesse.score] : 'bg-surface-2')} />
        ))}
      </div>
      <p className="text-sm" aria-live="polite">
        {vide ? (
          <span className="text-encre-douce">Au moins {minimum} caractères. Une phrase de plusieurs mots est idéale.</span>
        ) : (
          <>
            <span className="font-semibold">Robustesse : {robustesse.libelle}.</span>
            {robustesse.conseil ? <span className="text-encre-douce"> {robustesse.conseil}</span> : null}
          </>
        )}
      </p>
    </div>
  );
}

interface Telechargement {
  fichier: FichierSauvegardeGenere;
  format: FormatSauvegarde;
  chiffre: boolean;
}

/** Revue K (D-16) : justificatifs d'un format non pris en charge, restaurables en téléchargement seul. */
function NotePiecesTelechargementSeul({ fichier }: { fichier: FichierSauvegardeGenere }) {
  const message = messagePiecesTelechargementSeul(fichier.piecesTelechargementSeul, 'export');
  return message ? (
    <p role="note" className="rounded-champ bg-attention-fond px-3 py-2 text-attention">
      {message}
    </p>
  ) : null;
}

/** Étape « Le fichier a-t-il bien été enregistré ? » après un téléchargement. */
function ConfirmationTelechargement({ telechargement, onFermer, onRetour }: { telechargement: Telechargement; onFermer: () => void; onRetour: () => void }) {
  const toast = useToast();
  // Revue K (défaut n° 2) : une seule confirmation (verrou synchrone, double clic).
  const action = useActionUnique();
  const chargement = action.enCours;
  const confirmer = () =>
    action.executer(async () => {
      try {
        await enregistrerSauvegardeEffectuee(telechargement.fichier.meta, { format: telechargement.format, chiffre: telechargement.chiffre });
        toast.succes(`Sauvegarde exportée : ${telechargement.fichier.nomFichier}`, { duree: 8000 });
        onFermer();
      } catch (erreur) {
        toast.erreur(messageErreur(erreur));
      }
    });
  return (
    <div className="flex flex-col gap-4">
      <p className="text-lg font-semibold">Le fichier a-t-il bien été enregistré ?</p>
      <p>
        Le téléchargement de <span className="font-semibold break-all">{telechargement.fichier.nomFichier}</span> a été lancé. Vérifiez qu’il apparaît
        dans vos téléchargements (ou à l’emplacement choisi) avant de confirmer : la date de dernière sauvegarde n’est enregistrée qu’après
        votre confirmation.
      </p>
      <NotePiecesTelechargementSeul fichier={telechargement.fichier} />
      <div className="flex flex-wrap justify-end gap-2 border-t border-trait pt-4">
        <Bouton onClick={onRetour} disabled={chargement}>
          Non, recommencer
        </Bouton>
        <Bouton variante="principal" chargement={chargement} onClick={() => void confirmer()}>
          Oui, il est enregistré
        </Bouton>
      </div>
    </div>
  );
}

function FormulaireExport({ onFermer, onChargement }: { onFermer: () => void; onChargement: (c: boolean) => void }) {
  const toast = useToast();
  const [telechargement, setTelechargement] = useState<Telechargement | null>(null);
  const [format, setFormat] = useState<FormatSauvegarde>('zip');
  const [chiffrer, setChiffrer] = useState(false);
  const [motDePasse, setMotDePasse] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [afficher, setAfficher] = useState(false);
  const [erreurs, setErreurs] = useState<{ motDePasse?: string; confirmation?: string }>({});
  // Revue K (défaut n° 2) : un seul export à la fois (verrou synchrone, double clic).
  const action = useActionUnique();
  const chargement = action.enCours;
  const robustesse = evaluerRobustesse(motDePasse);

  const exporter = (e: FormEvent) => {
    e.preventDefault();
    void action.executer(exporterUneFois);
  };

  const exporterUneFois = async () => {
    if (chiffrer) {
      const problemes: typeof erreurs = {};
      if (!robustesse.acceptable) problemes.motDePasse = `Mot de passe trop faible : au moins ${LONGUEUR_MIN_MOT_DE_PASSE} caractères, robustesse « Moyen » au minimum.`;
      else if (confirmation !== motDePasse) problemes.confirmation = 'Les deux mots de passe ne sont pas identiques.';
      setErreurs(problemes);
      if (Object.keys(problemes).length > 0) return;
    }
    onChargement(true);
    try {
      const resultat = await exporterSauvegarde({ format, motDePasse: chiffrer ? motDePasse : undefined });
      if (resultat.statut === 'enregistree') {
        const note = messagePiecesTelechargementSeul(resultat.fichier.piecesTelechargementSeul, 'export');
        toast.succes(`Sauvegarde exportée : ${resultat.fichier.nomFichier}${note ? `. ${note}` : ''}`, { duree: note ? 15_000 : 8000 });
        onFermer();
      } else if (resultat.statut === 'telechargee') {
        setTelechargement({ fichier: resultat.fichier, format, chiffre: chiffrer });
      }
    } catch (erreur) {
      toast.erreur(messageErreur(erreur));
    } finally {
      onChargement(false);
    }
  };

  const typeMotDePasse = afficher ? 'text' : 'password';
  if (telechargement) {
    return (
      <ConfirmationTelechargement
        telechargement={telechargement}
        onFermer={onFermer}
        onRetour={() => {
          setTelechargement(null);
          toast.info('La date de dernière sauvegarde n’a pas été modifiée. Vous pouvez relancer l’export.');
        }}
      />
    );
  }
  return (
    <form onSubmit={exporter} noValidate className="flex flex-col gap-5">
      <ChoixRadio
        legende="Format"
        options={[
          { valeur: 'zip', libelle: 'Archive ZIP (recommandé)', aide: 'Données et pièces jointes (photos de bordereaux) dans un seul fichier compressé.' },
          { valeur: 'json', libelle: 'Fichier JSON', aide: 'Un seul fichier texte, pièces jointes incluses ; plus volumineux.' },
        ]}
        valeur={format}
        onChange={setFormat}
      />
      <div className="flex flex-col gap-3">
        <CaseACocher
          libelle="Protéger par un mot de passe (chiffrement AES-256)"
          aide="Recommandé si le fichier est copié sur une clé USB, envoyé ou stocké en ligne."
          coche={chiffrer}
          onChange={setChiffrer}
        />
        {chiffrer ? (
          <div className="flex flex-col gap-4 rounded-champ border border-trait bg-surface-2 p-4">
            <ChampTexte
              libelle="Mot de passe"
              type={typeMotDePasse}
              autoComplete="new-password"
              spellCheck={false}
              value={motDePasse}
              onChange={(e) => setMotDePasse(e.target.value)}
              erreur={erreurs.motDePasse}
              name="mot-de-passe-sauvegarde"
            />
            <IndicateurRobustesse robustesse={robustesse} vide={motDePasse === ''} />
            <ChampTexte
              libelle="Confirmer le mot de passe"
              type={typeMotDePasse}
              autoComplete="new-password"
              spellCheck={false}
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
              erreur={erreurs.confirmation}
              name="confirmation-mot-de-passe-sauvegarde"
            />
            <CaseACocher libelle="Afficher les mots de passe" coche={afficher} onChange={setAfficher} />
            <p className="rounded-champ bg-attention-fond px-3 py-2 text-sm font-semibold text-attention">
              Sans ce mot de passe, la sauvegarde est irrécupérable : personne ne peut la déchiffrer. Notez-le en lieu sûr.
            </p>
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t border-trait pt-4">
        <Bouton onClick={onFermer} disabled={chargement}>
          Annuler
        </Bouton>
        <Bouton type="submit" variante="principal" chargement={chargement}>
          {chargement ? 'Préparation…' : 'Exporter'}
        </Bouton>
      </div>
    </form>
  );
}

export function DialogueExport({ ouvert, onFermer }: { ouvert: boolean; onFermer: () => void }) {
  const [chargement, setChargement] = useState(false);
  return (
    <Dialogue
      ouvert={ouvert}
      onFermer={() => {
        if (!chargement) onFermer();
      }}
      titre="Exporter une sauvegarde"
      description="Le fichier est téléchargé sur cet appareil. Copiez-le ensuite ailleurs (clé USB, autre ordinateur)."
      fermerAuClicExterieur={!chargement}
      taille="large"
    >
      {ouvert ? <FormulaireExport onFermer={onFermer} onChargement={setChargement} /> : null}
    </Dialogue>
  );
}
