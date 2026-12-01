/**
 * Dialogue « Enregistrer comme profil » : la configuration courante devient un profil réutilisable
 * (nouveau profil, ou mise à jour du profil de l'utilisateur en cours d'utilisation).
 */
import { useState } from 'react';
import { LONGUEUR_MAX } from '@/domaine/schemas';
import type { ProfilImport } from '@/domaine/types';
import { ErreurValidation, messageErreur } from '@/donnees/erreurs';
import { creerProfil, modifierProfil } from '@/donnees/profilsImport';
import type { ConfigurationImport } from '@/import-csv/types';
import { Bouton } from '@/ui/Bouton';
import { ChampTexte, ZoneTexte } from '@/ui/Champ';
import { Dialogue } from '@/ui/Dialogue';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';

export interface ProprietesEnregistrerProfil {
  ouvert: boolean;
  onFermer: () => void;
  configuration: ConfigurationImport;
  profilActuel: ProfilImport | null;
  onEnregistre: (profil: ProfilImport) => void;
}

export function EnregistrerProfil(props: ProprietesEnregistrerProfil) {
  return (
    <Dialogue
      ouvert={props.ouvert}
      onFermer={props.onFermer}
      titre="Enregistrer comme profil"
      description="La prochaine fois, ce format sera reconnu automatiquement."
    >
      {props.ouvert ? <FormulaireProfil {...props} /> : null}
    </Dialogue>
  );
}

function FormulaireProfil({ onFermer, configuration, profilActuel, onEnregistre }: ProprietesEnregistrerProfil) {
  const toast = useToast();
  const modifiable = profilActuel !== null && !profilActuel.predefini;
  const [mode, setMode] = useState<'nouveau' | 'mise-a-jour'>(modifiable ? 'mise-a-jour' : 'nouveau');
  const [nom, setNom] = useState(modifiable ? profilActuel.nom : '');
  const [description, setDescription] = useState(modifiable ? (profilActuel.description ?? '') : '');
  const [erreur, setErreur] = useState<string | undefined>();
  // Revue K (défaut n° 2) : un seul enregistrement à la fois (verrou synchrone, double clic).
  const action = useActionUnique();
  const chargement = action.enCours;

  const enregistrer = () =>
    action.executer(async () => {
      if (nom.trim() === '') {
        setErreur('Donnez un nom au profil (par exemple « RIA — relevé mensuel »).');
        return;
      }
      setErreur(undefined);
      try {
        const donnees = { ...configuration, nom: nom.trim(), description: description.trim() || undefined, version: 1, predefini: false };
        const profil =
          mode === 'mise-a-jour' && modifiable ? await modifierProfil(profilActuel.id, donnees) : await creerProfil(donnees);
        toast.succes(mode === 'mise-a-jour' && modifiable ? `Profil « ${profil.nom} » mis à jour` : `Profil « ${profil.nom} » enregistré`);
        onEnregistre(profil);
        onFermer();
      } catch (e) {
        setErreur(e instanceof ErreurValidation ? (e.parChamp().nom ?? e.message) : messageErreur(e));
      }
    });

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void enregistrer();
      }}
    >
      {modifiable ? (
        <fieldset className="flex flex-col">
          <legend className="mb-1 font-semibold">Que faire ?</legend>
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input type="radio" name="mode-profil" className="size-5 accent-[var(--bic)]" checked={mode === 'mise-a-jour'} onChange={() => setMode('mise-a-jour')} />
            Mettre à jour « {profilActuel.nom} »
          </label>
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input type="radio" name="mode-profil" className="size-5 accent-[var(--bic)]" checked={mode === 'nouveau'} onChange={() => setMode('nouveau')} />
            Créer un nouveau profil
          </label>
        </fieldset>
      ) : null}
      <ChampTexte
        libelle="Nom du profil"
        obligatoire
        value={nom}
        maxLength={LONGUEUR_MAX.court}
        autoComplete="off"
        onChange={(e) => setNom(e.target.value)}
        placeholder="RIA — relevé mensuel…"
        erreur={erreur}
      />
      <ZoneTexte
        libelle="Description"
        value={description}
        maxLength={LONGUEUR_MAX.commentaire}
        onChange={(e) => setDescription(e.target.value)}
        aide="Facultatif : d’où vient ce fichier, comment l’exporter…"
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Bouton onClick={onFermer}>Annuler</Bouton>
        <Bouton type="submit" variante="principal" chargement={chargement} data-action-principale>
          Enregistrer le profil
        </Bouton>
      </div>
    </form>
  );
}
