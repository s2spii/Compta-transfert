/**
 * Paramètres › Sécurité (D-12) : activer, changer ou désactiver le code PIN (ancien code
 * exigé), délai de verrouillage automatique, verrouillage immédiat.
 */
import { useState, type FormEvent } from 'react';
import type { Parametres } from '@/domaine/types';
import { ErreurValidation, messageErreur } from '@/donnees/erreurs';
import { BoutonVerrouiller } from '@/securite/BoutonVerrouiller';
import { messageFormatPin } from '@/securite/pin';
import { activerPin, desactiverPin, ErreurPinIncorrect, modifierDelaiInactivite, verrouillageDisponible } from '@/securite/verrouillage';
import { Badge } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { ChampTexte, Selecteur } from '@/ui/Champ';
import { Dialogue } from '@/ui/Dialogue';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { Section } from './commun';

const DELAIS = [1, 2, 5, 10, 15, 30, 60] as const;

type ModeDialogue = 'activer' | 'changer' | 'desactiver';

const TITRES: Record<ModeDialogue, string> = {
  activer: 'Activer le verrouillage',
  changer: 'Changer le code PIN',
  desactiver: 'Désactiver le verrouillage',
};

const PROPRIETES_PIN = {
  type: 'password',
  inputMode: 'numeric',
  pattern: '[0-9]*',
  maxLength: 8,
  autoComplete: 'off',
  spellCheck: false,
  classeSaisie: 'chiffres tracking-[0.3em]',
} as const;

function chiffresSeuls(valeur: string): string {
  return valeur.replace(/\D/g, '').slice(0, 8);
}

function FormulairePin({ mode, onFermer, onChargement }: { mode: ModeDialogue; onFermer: () => void; onChargement: (c: boolean) => void }) {
  const toast = useToast();
  const [ancien, setAncien] = useState('');
  const [nouveau, setNouveau] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [erreurs, setErreurs] = useState<Partial<Record<'ancien' | 'nouveau' | 'confirmation', string>>>({});
  // Revue K (défaut n° 2) : une seule vérification à la fois (verrou synchrone, double clic).
  const action = useActionUnique();
  const chargement = action.enCours;
  const avecAncien = mode !== 'activer';
  const avecNouveau = mode !== 'desactiver';

  const valider = (e: FormEvent) => {
    e.preventDefault();
    void action.executer(validerUneFois);
  };

  const validerUneFois = async () => {
    const problemes: typeof erreurs = {};
    if (avecAncien && ancien === '') problemes.ancien = 'Saisissez le code actuel.';
    if (avecNouveau) {
      const format = messageFormatPin(nouveau);
      if (format) problemes.nouveau = format;
      else if (confirmation !== nouveau) problemes.confirmation = 'Les deux codes ne sont pas identiques.';
    }
    setErreurs(problemes);
    if (Object.keys(problemes).length > 0) return;
    onChargement(true);
    try {
      if (mode === 'desactiver') {
        await desactiverPin(ancien);
        toast.succes('Verrouillage désactivé');
      } else {
        await activerPin(nouveau, avecAncien ? ancien : undefined);
        toast.succes(mode === 'activer' ? 'Verrouillage activé' : 'Code PIN changé');
      }
      onFermer();
    } catch (erreur) {
      if (erreur instanceof ErreurPinIncorrect) {
        setAncien('');
        setErreurs({ ancien: erreur.message });
      } else if (erreur instanceof ErreurValidation) {
        setErreurs({ nouveau: erreur.message });
      } else toast.erreur(messageErreur(erreur));
    } finally {
      onChargement(false);
    }
  };

  return (
    <form id="formulaire-pin" onSubmit={(e) => void valider(e)} noValidate className="flex flex-col gap-4">
      {avecAncien ? (
        <ChampTexte
          libelle="Code actuel"
          value={ancien}
          onChange={(e) => setAncien(chiffresSeuls(e.target.value))}
          erreur={erreurs.ancien}
          name="pin-actuel"
          {...PROPRIETES_PIN}
        />
      ) : null}
      {avecNouveau ? (
        <>
          <ChampTexte
            libelle={mode === 'changer' ? 'Nouveau code' : 'Code PIN'}
            aide="4 à 8 chiffres."
            value={nouveau}
            onChange={(e) => setNouveau(chiffresSeuls(e.target.value))}
            erreur={erreurs.nouveau}
            name="pin-nouveau"
            {...PROPRIETES_PIN}
          />
          <ChampTexte
            libelle="Confirmer le code"
            value={confirmation}
            onChange={(e) => setConfirmation(chiffresSeuls(e.target.value))}
            erreur={erreurs.confirmation}
            name="pin-confirmation"
            {...PROPRIETES_PIN}
          />
        </>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <Bouton onClick={onFermer} disabled={chargement}>
          Annuler
        </Bouton>
        <Bouton type="submit" variante={mode === 'desactiver' ? 'danger' : 'principal'} chargement={chargement}>
          {mode === 'desactiver' ? 'Désactiver' : mode === 'activer' ? 'Activer' : 'Changer le code'}
        </Bouton>
      </div>
    </form>
  );
}

function DialoguePin({ mode, onFermer }: { mode: ModeDialogue | null; onFermer: () => void }) {
  const [chargement, setChargement] = useState(false);
  return (
    <Dialogue
      ouvert={mode !== null}
      onFermer={() => {
        if (!chargement) onFermer();
      }}
      titre={mode ? TITRES[mode] : ''}
      fermerAuClicExterieur={!chargement}
      description={
        mode === 'desactiver'
          ? 'L’application ne demandera plus de code. Le code actuel est nécessaire pour confirmer.'
          : 'Choisissez un code de 4 à 8 chiffres, facile à retenir pour vous mais pas évident (évitez 1234 ou votre année de naissance).'
      }
    >
      {mode ? <FormulairePin key={mode} mode={mode} onFermer={onFermer} onChargement={setChargement} /> : null}
    </Dialogue>
  );
}

export function SectionSecurite({ parametres }: { parametres: Parametres }) {
  const toast = useToast();
  const [dialogue, setDialogue] = useState<ModeDialogue | null>(null);
  const actif = verrouillageDisponible(parametres);
  const delai = parametres.verrouillage.delaiInactiviteMinutes;
  const options = (DELAIS as readonly number[]).includes(delai) ? DELAIS : [...DELAIS, delai].sort((a, b) => a - b);

  const changerDelai = async (valeur: string) => {
    const minutes = Number(valeur);
    if (!Number.isInteger(minutes)) return;
    try {
      await modifierDelaiInactivite(minutes);
      toast.succes(`Verrouillage automatique après ${minutes} minute${minutes > 1 ? 's' : ''} d’inactivité`);
    } catch (erreur) {
      toast.erreur(messageErreur(erreur));
    }
  };

  return (
    <Section
      id="securite"
      titre="Sécurité"
      intro={
        <>
          <p>
            Le code PIN empêche une autre personne de consulter ou modifier l’application quand vous vous éloignez de la caisse. Après
            5 codes faux, il faut attendre avant de réessayer, de plus en plus longtemps.
          </p>
          <p>Il protège l’accès, mais ne chiffre pas les données enregistrées : verrouillez aussi la session de l’appareil.</p>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold">Verrouillage par code PIN</span>
          {actif ? <Badge ton="succes">Activé</Badge> : <Badge>Désactivé</Badge>}
        </div>

        {actif ? (
          <>
            <Selecteur
              libelle="Verrouiller automatiquement après"
              aide="Durée sans aucune action (toucher, clic, frappe) avant que l’application se verrouille."
              options={options.map((m) => ({ valeur: String(m), libelle: `${m} minute${m > 1 ? 's' : ''}` }))}
              valeur={String(delai)}
              onChange={(v) => void changerDelai(v)}
              className="max-w-xs"
              name="delaiInactivite"
            />
            <div className="flex flex-wrap gap-2">
              <BoutonVerrouiller variante="principal" />
              <Bouton onClick={() => setDialogue('changer')}>Changer le code</Bouton>
              <Bouton variante="discret" onClick={() => setDialogue('desactiver')}>
                Désactiver le verrouillage
              </Bouton>
            </div>
          </>
        ) : (
          <div>
            <Bouton variante="principal" onClick={() => setDialogue('activer')}>
              Activer le verrouillage
            </Bouton>
          </div>
        )}
      </div>
      <DialoguePin mode={dialogue} onFermer={() => setDialogue(null)} />
    </Section>
  );
}
