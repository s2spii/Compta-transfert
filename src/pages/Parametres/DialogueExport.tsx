/**
 * Export d'une sauvegarde : ZIP (recommandé) ou JSON, chiffrée ou non (mot de passe saisi deux
 * fois, indicateur de robustesse).
 */
import { clsx } from 'clsx';
import { useState, type FormEvent } from 'react';
import { messageErreur } from '@/donnees/erreurs';
import { exporterSauvegarde, type FormatSauvegarde } from '@/sauvegarde/export';
import { evaluerRobustesse, LONGUEUR_MIN_MOT_DE_PASSE, type Robustesse } from '@/securite/robustesse';
import { Bouton } from '@/ui/Bouton';
import { CaseACocher, ChampTexte } from '@/ui/Champ';
import { Dialogue } from '@/ui/Dialogue';
import { useToast } from '@/ui/Toasts';
import { ChoixRadio } from './commun';

const COULEURS_ROBUSTESSE = ['bg-critique', 'bg-critique', 'bg-attention', 'bg-succes', 'bg-succes'] as const;

function IndicateurRobustesse({ robustesse, vide }: { robustesse: Robustesse; vide: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="grid grid-cols-4 gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={clsx('h-1.5 rounded-full', !vide && robustesse.score >= n ? COULEURS_ROBUSTESSE[robustesse.score] : 'bg-surface-2')} />
        ))}
      </div>
      <p className="text-sm" aria-live="polite">
        {vide ? (
          <span className="text-encre-douce">Au moins {LONGUEUR_MIN_MOT_DE_PASSE} caractères. Une phrase de plusieurs mots est idéale.</span>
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

function FormulaireExport({ onFermer, onChargement }: { onFermer: () => void; onChargement: (c: boolean) => void }) {
  const toast = useToast();
  const [format, setFormat] = useState<FormatSauvegarde>('zip');
  const [chiffrer, setChiffrer] = useState(false);
  const [motDePasse, setMotDePasse] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [afficher, setAfficher] = useState(false);
  const [erreurs, setErreurs] = useState<{ motDePasse?: string; confirmation?: string }>({});
  const [chargement, setChargement] = useState(false);
  const robustesse = evaluerRobustesse(motDePasse);

  const exporter = async (e: FormEvent) => {
    e.preventDefault();
    if (chiffrer) {
      const problemes: typeof erreurs = {};
      if (!robustesse.acceptable) problemes.motDePasse = `Mot de passe trop faible : au moins ${LONGUEUR_MIN_MOT_DE_PASSE} caractères, robustesse « Moyen » au minimum.`;
      else if (confirmation !== motDePasse) problemes.confirmation = 'Les deux mots de passe ne sont pas identiques.';
      setErreurs(problemes);
      if (Object.keys(problemes).length > 0) return;
    }
    setChargement(true);
    onChargement(true);
    try {
      const fichier = await exporterSauvegarde({ format, motDePasse: chiffrer ? motDePasse : undefined });
      toast.succes(`Sauvegarde exportée : ${fichier.nomFichier}`, { duree: 8000 });
      onFermer();
    } catch (erreur) {
      toast.erreur(messageErreur(erreur));
    } finally {
      setChargement(false);
      onChargement(false);
    }
  };

  const typeMotDePasse = afficher ? 'text' : 'password';
  return (
    <form onSubmit={(e) => void exporter(e)} noValidate className="flex flex-col gap-5">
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
