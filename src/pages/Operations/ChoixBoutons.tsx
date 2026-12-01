/**
 * Choix exclusif présenté en gros boutons (opérateur, type) : de vrais boutons radio natifs
 * (flèches du clavier, lecteurs d'écran) habillés en boutons de 56 px de haut.
 */
import { clsx } from 'clsx';
import { useId, type ReactNode } from 'react';

export interface OptionChoix<V extends string> {
  valeur: V;
  libelle: ReactNode;
  /** Classes de la pastille de couleur (facultatif). */
  pastille?: string;
}

interface Proprietes<V extends string> {
  legende: string;
  options: readonly OptionChoix<V>[];
  valeur: V | '';
  onChange: (valeur: V) => void;
  erreur?: string | undefined;
  /** Nom commun des radios (déduit sinon). */
  nom?: string;
  className?: string;
}

export function ChoixBoutons<V extends string>({ legende, options, valeur, onChange, erreur, nom, className }: Proprietes<V>) {
  const id = useId();
  const groupe = nom ?? id;
  return (
    <fieldset className={clsx('flex flex-col gap-1.5', className)} aria-describedby={erreur ? `${id}-erreur` : undefined}>
      <legend className="mb-1.5 font-semibold">
        {legende}
        <span className="text-critique" aria-hidden="true">
          {' '}*
        </span>
      </legend>
      <div className={clsx('grid gap-2', options.length === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
        {options.map((o) => (
          <div key={o.valeur} className="relative">
            <input
              type="radio"
              name={groupe}
              id={`${id}-${o.valeur}`}
              value={o.valeur}
              checked={valeur === o.valeur}
              onChange={() => onChange(o.valeur)}
              className="peer sr-only"
            />
            <label
              htmlFor={`${id}-${o.valeur}`}
              className={clsx(
                'flex min-h-14 cursor-pointer select-none flex-col items-center justify-center gap-0.5 rounded-bouton border-2 px-2 py-2 text-center font-semibold',
                'border-trait-fort bg-surface text-encre hover:bg-surface-2',
                'peer-checked:border-bic peer-checked:bg-bic-clair peer-checked:text-bic',
                'peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-bic',
                erreur && 'border-critique',
              )}
            >
              {o.pastille ? <span className={clsx('size-3 rounded-sm', o.pastille)} aria-hidden="true" /> : null}
              <span>{o.libelle}</span>
            </label>
          </div>
        ))}
      </div>
      {erreur ? (
        <p id={`${id}-erreur`} className="text-sm font-semibold text-critique">
          {erreur}
        </p>
      ) : null}
    </fieldset>
  );
}
