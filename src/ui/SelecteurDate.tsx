/**
 * Sélecteurs de date natifs (calendrier du système, accessible et adapté au mobile).
 */
import { clsx } from 'clsx';
import type { InputHTMLAttributes } from 'react';
import { dateHeureLocaleVersIso, estJourValide, heureLocale, jourLocal, type Jour } from '@/domaine/dates';
import { Champ, CLASSES_SAISIE } from './Champ';

type ProprietesBase = Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'value' | 'onChange' | 'type' | 'className' | 'min' | 'max'> & {
  libelle: string;
  aide?: string;
  erreur?: string | undefined;
  obligatoire?: boolean;
  libelleMasque?: boolean;
  className?: string;
};

export interface ProprietesSelecteurDate extends ProprietesBase {
  /** Jour `YYYY-MM-DD`, ou chaîne vide si aucun jour n'est choisi. */
  valeur: Jour;
  onChange: (jour: Jour) => void;
  min?: Jour;
  max?: Jour;
}

/** Choix d'un jour (`YYYY-MM-DD`). */
export function SelecteurDate({ libelle, aide, erreur, obligatoire = false, libelleMasque = false, className, valeur, onChange, min, max, ...props }: ProprietesSelecteurDate) {
  return (
    <Champ libelle={libelle} aide={aide} erreur={erreur} obligatoire={obligatoire} libelleMasque={libelleMasque} {...(className ? { className } : {})}>
      {(a11y) => (
        <input
          type="date"
          className={clsx(CLASSES_SAISIE, 'chiffres')}
          value={valeur}
          min={min}
          max={max}
          onChange={(e) => onChange(estJourValide(e.target.value) ? e.target.value : '')}
          {...props}
          {...a11y}
        />
      )}
    </Champ>
  );
}

export interface ProprietesSelecteurDateHeure extends ProprietesBase {
  /** Horodatage ISO (UTC) ou `null`. */
  valeurIso: string | null;
  onChange: (iso: string | null) => void;
}

/** Choix d'une date et d'une heure locales ; renvoie un horodatage ISO UTC. */
export function SelecteurDateHeure({ libelle, aide, erreur, obligatoire = false, libelleMasque = false, className, valeurIso, onChange, ...props }: ProprietesSelecteurDateHeure) {
  const valeurLocale = valeurIso ? `${jourLocal(valeurIso)}T${heureLocale(valeurIso)}` : '';
  return (
    <Champ libelle={libelle} aide={aide} erreur={erreur} obligatoire={obligatoire} libelleMasque={libelleMasque} {...(className ? { className } : {})}>
      {(a11y) => (
        <input
          type="datetime-local"
          className={clsx(CLASSES_SAISIE, 'chiffres')}
          value={valeurLocale}
          onChange={(e) => {
            const [jour, heure] = e.target.value.split('T');
            onChange(jour && heure && estJourValide(jour) ? dateHeureLocaleVersIso(jour, heure) : null);
          }}
          {...props}
          {...a11y}
        />
      )}
    </Champ>
  );
}
