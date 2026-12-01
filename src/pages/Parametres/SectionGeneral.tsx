/**
 * Paramètres › Général : nom du poste et devise des balances.
 */
import { useState, type FormEvent } from 'react';
import type { Parametres } from '@/domaine/types';
import { ErreurValidation, messageErreur } from '@/donnees/erreurs';
import { mettreAJourParametres } from '@/donnees/parametres';
import { ChampTexte, Selecteur } from '@/ui/Champ';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { PiedFormulaire, Section, useFormulaireSection, type SignalerModification } from './commun';

const DEVISES = [
  { valeur: 'EUR', libelle: 'Euro (EUR)' },
  { valeur: 'CHF', libelle: 'Franc suisse (CHF)' },
  { valeur: 'GBP', libelle: 'Livre sterling (GBP)' },
  { valeur: 'USD', libelle: 'Dollar américain (USD)' },
  { valeur: 'CAD', libelle: 'Dollar canadien (CAD)' },
  { valeur: 'XOF', libelle: 'Franc CFA BCEAO (XOF)' },
  { valeur: 'XAF', libelle: 'Franc CFA BEAC (XAF)' },
  { valeur: 'MAD', libelle: 'Dirham marocain (MAD)' },
] as const;

const extraire = (p: Parametres) => ({ nomPoste: p.nomPoste, deviseParDefaut: p.deviseParDefaut });

export function SectionGeneral({ parametres, signaler }: { parametres: Parametres; signaler: SignalerModification }) {
  const toast = useToast();
  const formulaire = useFormulaireSection('general', parametres, extraire, signaler);
  const { valeur, setValeur } = formulaire;
  const [erreurs, setErreurs] = useState<Record<string, string>>({});
  // Revue K (défaut n° 2) : une seule exécution à la fois (verrou synchrone, double clic).
  const action = useActionUnique();
  const chargement = action.enCours;
  const options = DEVISES.some((d) => d.valeur === valeur.deviseParDefaut)
    ? DEVISES
    : [...DEVISES, { valeur: valeur.deviseParDefaut, libelle: valeur.deviseParDefaut }];

  const enregistrer = (e: FormEvent) => {
    e.preventDefault();
    void action.executer(async () => {
      setErreurs({});
      try {
        await mettreAJourParametres({ nomPoste: valeur.nomPoste.trim(), deviseParDefaut: valeur.deviseParDefaut });
        toast.succes('Paramètres enregistrés');
      } catch (erreur) {
        if (erreur instanceof ErreurValidation) setErreurs(erreur.parChamp());
        toast.erreur(messageErreur(erreur));
      }
    });
  };

  return (
    <Section id="general" titre="Général">
      <form onSubmit={(e) => void enregistrer(e)} noValidate>
        <div className="grid gap-4 md:grid-cols-2">
          <ChampTexte
            libelle="Nom du poste"
            aide="Apparaît dans le journal d’audit et dans les sauvegardes, pour savoir quel appareil a fait quoi."
            value={valeur.nomPoste}
            onChange={(e) => setValeur((v) => ({ ...v, nomPoste: e.target.value }))}
            erreur={erreurs.nomPoste}
            obligatoire
            maxLength={50}
            autoComplete="off"
            name="nomPoste"
          />
          <Selecteur
            libelle="Devise des balances"
            aide="Seules les opérations dans cette devise comptent dans les balances. Ne la changez que si l’épicerie ne travaille pas en euros."
            options={options}
            valeur={valeur.deviseParDefaut}
            onChange={(d) => setValeur((v) => ({ ...v, deviseParDefaut: d || v.deviseParDefaut }))}
            erreur={erreurs.deviseParDefaut}
            name="deviseParDefaut"
          />
        </div>
        <PiedFormulaire modifie={formulaire.modifie} chargement={chargement} onAnnuler={formulaire.annuler} />
      </form>
    </Section>
  );
}
