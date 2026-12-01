/**
 * Actions secondaires repliées derrière un bouton « ⋯ » (motif de divulgation : `aria-expanded`
 * + `aria-controls`). Prévu pour les lignes compactes sur mobile : le bouton reste dans la ligne
 * et le panneau d'actions s'ouvre en dessous, sur toute la largeur (parent en `flex-wrap`).
 */
import { clsx } from 'clsx';
import { useId, useState, type ReactNode } from 'react';
import { IconeMenu } from './icones';

export interface ProprietesActionsRepliees {
  /** Nom accessible du bouton, précis (« Actions : envoi Western Union de 09:35 »). */
  libelle: string;
  /** Boutons d'action affichés une fois le panneau ouvert. */
  children: ReactNode;
  className?: string;
}

export function ActionsRepliees({ libelle, children, className }: ProprietesActionsRepliees) {
  const [ouvert, setOuvert] = useState(false);
  const id = useId();
  return (
    <>
      <button
        type="button"
        aria-label={libelle}
        aria-expanded={ouvert}
        aria-controls={id}
        onClick={() => setOuvert((o) => !o)}
        className={clsx(
          'inline-flex size-11 shrink-0 items-center justify-center rounded-bouton text-encre-douce transition-colors hover:bg-surface-2 hover:text-encre',
          ouvert && 'bg-surface-2 text-encre',
          className,
        )}
      >
        <IconeMenu taille={22} />
      </button>
      <div id={id} hidden={!ouvert} className="basis-full border-t border-trait pt-2">
        <div className="flex flex-wrap justify-end gap-2">{children}</div>
      </div>
    </>
  );
}
