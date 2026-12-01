/**
 * Carte : bloc de contenu sur fond `surface`. `registre` ajoute le trait de marge rouge
 * (signature visuelle) pour les blocs « registre » importants (balances, journée).
 */
import { clsx } from 'clsx';
import type { HTMLAttributes, ReactNode } from 'react';

export interface ProprietesCarte extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  titre?: ReactNode;
  /** Niveau du titre (défaut 2). */
  niveauTitre?: 2 | 3;
  /** Actions alignées à droite du titre. */
  actions?: ReactNode;
  registre?: boolean;
  /** Supprime le padding intérieur (tableaux bord à bord). */
  sansMarge?: boolean;
  as?: 'section' | 'article' | 'div';
}

export function Carte({
  titre,
  niveauTitre = 2,
  actions,
  registre = false,
  sansMarge = false,
  as: Element = 'section',
  className,
  children,
  ...props
}: ProprietesCarte) {
  const Titre = niveauTitre === 2 ? 'h2' : 'h3';
  return (
    <Element className={clsx('rounded-carte border border-trait bg-surface', className)} {...props}>
      {titre !== undefined || actions !== undefined ? (
        <header className={clsx('flex flex-wrap items-center justify-between gap-3 px-4 pt-4 sm:px-5', registre && 'trait-marge pl-5 sm:pl-6')}>
          {titre !== undefined ? <Titre className="text-lg font-bold leading-tight">{titre}</Titre> : <span />}
          {actions !== undefined ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={clsx(!sansMarge && 'p-4 sm:p-5', registre && titre === undefined && 'trait-marge pl-5 sm:pl-6')}>{children}</div>
    </Element>
  );
}
