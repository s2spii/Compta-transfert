/**
 * Paramètres › Alertes (D-07) : seuils et fenêtres utilisés par la détection des alertes.
 */
import { useState, type FormEvent } from 'react';
import type { Parametres } from '@/domaine/types';
import { ErreurValidation, messageErreur } from '@/donnees/erreurs';
import { mettreAJourParametres } from '@/donnees/parametres';
import { ChampTexte } from '@/ui/Champ';
import { ChampMontant } from '@/ui/ChampMontant';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { PiedFormulaire, Section, useFormulaireSection, type SignalerModification } from './commun';

interface ValeursAlertes {
  seuilMontantInhabituelCentimes: number | null;
  seuilSoldeNegatifCentimes: number | null;
  toleranceEcartCentimes: number | null;
  fenetreDoublonMinutes: string;
  rappelSauvegardeJours: string;
}

const extraire = (p: Parametres): ValeursAlertes => ({
  seuilMontantInhabituelCentimes: p.seuilMontantInhabituelCentimes,
  seuilSoldeNegatifCentimes: p.seuilSoldeNegatifCentimes,
  toleranceEcartCentimes: p.toleranceEcartCentimes,
  fenetreDoublonMinutes: String(p.fenetreDoublonMinutes),
  rappelSauvegardeJours: String(p.rappelSauvegardeJours),
});

function entier(texte: string, min: number, max: number, nom: string): number | string {
  const n = Number(texte.trim());
  if (texte.trim() === '' || !Number.isInteger(n)) return `${nom} : nombre entier attendu.`;
  if (n < min || n > max) return `${nom} : entre ${min} et ${max}.`;
  return n;
}

export function SectionAlertes({ parametres, signaler }: { parametres: Parametres; signaler: SignalerModification }) {
  const toast = useToast();
  const formulaire = useFormulaireSection('alertes', parametres, extraire, signaler);
  const { valeur, setValeur } = formulaire;
  const [erreurs, setErreurs] = useState<Record<string, string>>({});
  // Revue K (défaut n° 2) : une seule exécution à la fois (verrou synchrone, double clic).
  const action = useActionUnique();
  const chargement = action.enCours;
  const devise = parametres.deviseParDefaut;
  const symbole = devise === 'EUR' ? '€' : devise;

  const enregistrer = (e: FormEvent) => {
    e.preventDefault();
    void action.executer(async () => {
      const nouvelles: Record<string, string> = {};
      const montants = ['seuilMontantInhabituelCentimes', 'seuilSoldeNegatifCentimes', 'toleranceEcartCentimes'] as const;
      for (const cle of montants) if (valeur[cle] === null) nouvelles[cle] = 'Montant obligatoire.';
      const fenetre = entier(valeur.fenetreDoublonMinutes, 0, 1440, 'Fenêtre');
      const rappel = entier(valeur.rappelSauvegardeJours, 1, 365, 'Rappel');
      if (typeof fenetre === 'string') nouvelles.fenetreDoublonMinutes = fenetre;
      if (typeof rappel === 'string') nouvelles.rappelSauvegardeJours = rappel;
      setErreurs(nouvelles);
      if (Object.keys(nouvelles).length > 0 || typeof fenetre === 'string' || typeof rappel === 'string') {
        toast.erreur('Certaines valeurs sont à corriger.');
        return;
      }
      try {
        await mettreAJourParametres(
          {
            seuilMontantInhabituelCentimes: valeur.seuilMontantInhabituelCentimes ?? 0,
            seuilSoldeNegatifCentimes: valeur.seuilSoldeNegatifCentimes ?? 0,
            toleranceEcartCentimes: valeur.toleranceEcartCentimes ?? 0,
            fenetreDoublonMinutes: fenetre,
            rappelSauvegardeJours: rappel,
          },
          { resume: 'Modification des seuils d’alerte' },
        );
        toast.succes('Seuils d’alerte enregistrés');
      } catch (erreur) {
        if (erreur instanceof ErreurValidation) setErreurs(erreur.parChamp());
        toast.erreur(messageErreur(erreur));
      }
    });
  };

  return (
    <Section id="alertes" titre="Alertes" intro={<p>Ces seuils décident quand le tableau de bord vous signale quelque chose à vérifier.</p>}>
      <form onSubmit={(e) => void enregistrer(e)} noValidate>
        <div className="grid gap-x-4 gap-y-5 md:grid-cols-2">
          <ChampMontant
            libelle="Montant inhabituel à partir de"
            aide="Une opération plus élevée est signalée pour vérification."
            valeurCentimes={valeur.seuilMontantInhabituelCentimes}
            onChange={(c) => setValeur((v) => ({ ...v, seuilMontantInhabituelCentimes: c }))}
            erreur={erreurs.seuilMontantInhabituelCentimes}
            symbole={symbole}
          />
          <ChampMontant
            libelle="Solde négatif signalé au-delà de"
            aide="Alerte si la balance d’un opérateur descend sous moins ce montant."
            valeurCentimes={valeur.seuilSoldeNegatifCentimes}
            onChange={(c) => setValeur((v) => ({ ...v, seuilSoldeNegatifCentimes: c }))}
            erreur={erreurs.seuilSoldeNegatifCentimes}
            symbole={symbole}
          />
          <ChampMontant
            libelle="Écart de caisse toléré"
            aide="Écart accepté entre la balance constatée et la balance calculée avant de signaler la journée."
            valeurCentimes={valeur.toleranceEcartCentimes}
            onChange={(c) => setValeur((v) => ({ ...v, toleranceEcartCentimes: c }))}
            erreur={erreurs.toleranceEcartCentimes}
            symbole={symbole}
          />
          <ChampTexte
            libelle="Fenêtre de doublon (minutes)"
            aide="Deux opérations identiques (opérateur, type, montant) saisies à moins de ce délai sont signalées comme doublon probable."
            type="number"
            inputMode="numeric"
            min={0}
            max={1440}
            step={1}
            value={valeur.fenetreDoublonMinutes}
            onChange={(e) => setValeur((v) => ({ ...v, fenetreDoublonMinutes: e.target.value }))}
            erreur={erreurs.fenetreDoublonMinutes}
            name="fenetreDoublonMinutes"
            classeSaisie="chiffres"
          />
          <ChampTexte
            libelle="Rappel de sauvegarde (jours)"
            aide="Le tableau de bord rappelle d’exporter une sauvegarde quand la dernière est plus ancienne."
            type="number"
            inputMode="numeric"
            min={1}
            max={365}
            step={1}
            value={valeur.rappelSauvegardeJours}
            onChange={(e) => setValeur((v) => ({ ...v, rappelSauvegardeJours: e.target.value }))}
            erreur={erreurs.rappelSauvegardeJours}
            name="rappelSauvegardeJours"
            classeSaisie="chiffres"
          />
        </div>
        <PiedFormulaire modifie={formulaire.modifie} chargement={chargement} onAnnuler={formulaire.annuler} />
      </form>
    </Section>
  );
}
