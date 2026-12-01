/**
 * Boutons. Cibles ≥ 44 px (D-13), focus visible, état de chargement accessible.
 */
import { clsx } from 'clsx';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router';

export type VarianteBouton = 'principal' | 'secondaire' | 'discret' | 'danger';
export type TailleBouton = 'normal' | 'grand';

interface ProprietesVisuelles {
  variante?: VarianteBouton;
  taille?: TailleBouton;
  /** Icône placée avant le libellé. */
  icone?: ReactNode;
  pleineLargeur?: boolean;
}

const BASE =
  'inline-flex min-h-11 min-w-11 select-none items-center justify-center gap-2 rounded-bouton font-semibold ' +
  'transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-55';

const VARIANTES: Record<VarianteBouton, string> = {
  principal: 'bg-bic text-sur-bic hover:bg-bic-survol',
  secondaire: 'border border-trait-fort bg-surface text-encre hover:bg-surface-2',
  discret: 'text-bic hover:bg-bic-clair',
  danger: 'bg-critique text-surface hover:opacity-90',
};

const TAILLES: Record<TailleBouton, string> = {
  normal: 'px-4 text-[0.9375rem]',
  grand: 'min-h-14 px-6 text-lg',
};

/** Classes d'un bouton (utile pour styler un autre élément comme un bouton). */
export function classesBouton({ variante = 'secondaire', taille = 'normal', pleineLargeur = false }: ProprietesVisuelles = {}): string {
  return clsx(BASE, VARIANTES[variante], TAILLES[taille], pleineLargeur && 'w-full');
}

export interface ProprietesBouton extends ButtonHTMLAttributes<HTMLButtonElement>, ProprietesVisuelles {
  /** Affiche un indicateur et désactive le bouton pendant une action asynchrone. */
  chargement?: boolean;
}

export function Bouton({
  variante = 'secondaire',
  taille = 'normal',
  icone,
  pleineLargeur,
  chargement = false,
  disabled,
  className,
  children,
  type = 'button',
  ...props
}: ProprietesBouton) {
  return (
    <button
      type={type}
      className={clsx(classesBouton({ variante, taille, pleineLargeur: pleineLargeur ?? false }), className)}
      disabled={disabled === true || chargement}
      aria-busy={chargement || undefined}
      {...props}
    >
      {chargement ? (
        <span className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden="true" />
      ) : (
        icone
      )}
      {children}
    </button>
  );
}

export interface ProprietesLienBouton extends LinkProps, ProprietesVisuelles {}

/** Lien de navigation présenté comme un bouton. */
export function LienBouton({ variante = 'secondaire', taille = 'normal', icone, pleineLargeur, className, children, ...props }: ProprietesLienBouton) {
  return (
    <Link className={clsx(classesBouton({ variante, taille, pleineLargeur: pleineLargeur ?? false }), className)} {...props}>
      {icone}
      {children}
    </Link>
  );
}
