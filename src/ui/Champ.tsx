/**
 * Champs de formulaire accessibles : libellé associé, aide et erreur reliées par
 * `aria-describedby`, `aria-invalid` en cas d'erreur.
 */
import { clsx } from 'clsx';
import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { typo } from './typographie';

export const CLASSES_SAISIE =
  'block w-full min-h-11 rounded-champ border border-trait-fort bg-surface px-3 py-2 text-base text-encre ' +
  'placeholder:text-encre-douce/70 disabled:cursor-not-allowed disabled:bg-surface-2 disabled:opacity-70 ' +
  'aria-[invalid=true]:border-critique';

export interface ProprietesAccessibilite {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
  required?: boolean;
}

export interface ProprietesChamp {
  libelle: ReactNode;
  aide?: ReactNode;
  erreur?: string | undefined;
  obligatoire?: boolean;
  /** Masque visuellement le libellé (il reste lu par les lecteurs d'écran). */
  libelleMasque?: boolean;
  className?: string;
  /** Reçoit les attributs d'accessibilité à poser sur le contrôle. */
  children: (accessibilite: ProprietesAccessibilite) => ReactNode;
}

/** Enveloppe générique : libellé + contrôle + aide + erreur. */
export function Champ({ libelle, aide, erreur, obligatoire = false, libelleMasque = false, className, children }: ProprietesChamp) {
  const id = useId();
  const idAide = `${id}-aide`;
  const idErreur = `${id}-erreur`;
  const decrit = [aide ? idAide : null, erreur ? idErreur : null].filter(Boolean).join(' ');
  return (
    <div className={clsx('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className={clsx('font-semibold', libelleMasque && 'sr-only')}>
        {libelle}
        {obligatoire ? (
          <span className="text-critique" aria-hidden="true">
            {' '}*
          </span>
        ) : null}
      </label>
      {children({
        id,
        ...(decrit ? { 'aria-describedby': decrit } : {}),
        ...(erreur ? { 'aria-invalid': true as const } : {}),
        ...(obligatoire ? { required: true } : {}),
      })}
      {aide ? (
        <p id={idAide} className="text-sm text-encre-douce">
          {typo(aide)}
        </p>
      ) : null}
      {erreur ? (
        <p id={idErreur} className="text-sm font-semibold text-critique">
          {typo(erreur)}
        </p>
      ) : null}
    </div>
  );
}

type ProprietesCommunes = Omit<ProprietesChamp, 'children'>;

export interface ProprietesChampTexte extends ProprietesCommunes, Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className'> {
  classeSaisie?: string;
}

export function ChampTexte({ libelle, aide, erreur, obligatoire, libelleMasque, className, classeSaisie, ...props }: ProprietesChampTexte) {
  return (
    <Champ
      libelle={libelle}
      aide={aide}
      erreur={erreur}
      obligatoire={obligatoire ?? false}
      libelleMasque={libelleMasque ?? false}
      {...(className ? { className } : {})}
    >
      {(a11y) => <input type="text" className={clsx(CLASSES_SAISIE, classeSaisie)} {...props} {...a11y} />}
    </Champ>
  );
}

export interface OptionSelecteur<V extends string = string> {
  valeur: V;
  libelle: string;
  desactivee?: boolean;
}

export interface ProprietesSelecteur<V extends string = string>
  extends ProprietesCommunes,
    Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'className' | 'value' | 'onChange'> {
  options: readonly OptionSelecteur<V>[];
  valeur: V | '';
  onChange: (valeur: V | '') => void;
  /** Option vide en tête (ex. « Tous les opérateurs »). */
  optionVide?: string;
}

export function Selecteur<V extends string = string>({
  libelle,
  aide,
  erreur,
  obligatoire,
  libelleMasque,
  className,
  options,
  valeur,
  onChange,
  optionVide,
  ...props
}: ProprietesSelecteur<V>) {
  return (
    <Champ
      libelle={libelle}
      aide={aide}
      erreur={erreur}
      obligatoire={obligatoire ?? false}
      libelleMasque={libelleMasque ?? false}
      {...(className ? { className } : {})}
    >
      {(a11y) => (
        <select className={clsx(CLASSES_SAISIE, 'pr-8')} value={valeur} onChange={(e) => onChange(e.target.value as V | '')} {...props} {...a11y}>
          {optionVide !== undefined ? <option value="">{optionVide}</option> : null}
          {options.map((o) => (
            <option key={o.valeur} value={o.valeur} disabled={o.desactivee}>
              {o.libelle}
            </option>
          ))}
        </select>
      )}
    </Champ>
  );
}

export interface ProprietesZoneTexte extends ProprietesCommunes, Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id' | 'className'> {}

export function ZoneTexte({ libelle, aide, erreur, obligatoire, libelleMasque, className, rows = 3, ...props }: ProprietesZoneTexte) {
  return (
    <Champ
      libelle={libelle}
      aide={aide}
      erreur={erreur}
      obligatoire={obligatoire ?? false}
      libelleMasque={libelleMasque ?? false}
      {...(className ? { className } : {})}
    >
      {(a11y) => <textarea rows={rows} className={clsx(CLASSES_SAISIE, 'resize-y')} {...props} {...a11y} />}
    </Champ>
  );
}

export interface ProprietesCaseACocher extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'id' | 'onChange' | 'checked'> {
  libelle: ReactNode;
  aide?: ReactNode;
  coche: boolean;
  onChange: (coche: boolean) => void;
}

/** Case à cocher dont toute la ligne (≥ 44 px) est cliquable. */
export function CaseACocher({ libelle, aide, coche, onChange, className, ...props }: ProprietesCaseACocher) {
  const id = useId();
  return (
    <div className={clsx('flex flex-col', className)}>
      <label htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-3">
        <input
          id={id}
          type="checkbox"
          className="size-5 shrink-0 accent-[var(--bic)]"
          checked={coche}
          onChange={(e) => onChange(e.target.checked)}
          {...(aide ? { 'aria-describedby': `${id}-aide` } : {})}
          {...props}
        />
        <span>{libelle}</span>
      </label>
      {aide ? (
        <p id={`${id}-aide`} className="pl-8 text-sm text-encre-douce">
          {aide}
        </p>
      ) : null}
    </div>
  );
}
