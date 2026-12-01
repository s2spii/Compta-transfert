/**
 * États d'affichage : vide (avec action) et chargement (squelette).
 */
import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import { typo } from './typographie';

export interface ProprietesEtatVide {
  titre: string;
  message?: ReactNode;
  /** Action principale suggérée (bouton ou lien). */
  action?: ReactNode;
  icone?: ReactNode;
  className?: string;
}

/** Écran vide : explique la situation et propose l'action suivante. */
export function EtatVide({ titre, message, action, icone, className }: ProprietesEtatVide) {
  return (
    <div className={clsx('flex flex-col items-start gap-3 rounded-carte border border-dashed border-trait-fort px-5 py-8', className)}>
      {icone ? <span className="text-encre-douce">{icone}</span> : null}
      <p className="text-lg font-bold">{typo(titre)}</p>
      {message ? <div className="max-w-prose text-encre-douce">{typo(message)}</div> : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

export interface ProprietesSquelette {
  /** Nombre de lignes fictives. */
  lignes?: number;
  /** Texte lu par les lecteurs d'écran. */
  libelle?: string;
  className?: string;
}

/** Espace réservé pendant le chargement initial d'une requête. */
export function Squelette({ lignes = 3, libelle = 'Chargement…', className }: ProprietesSquelette) {
  return (
    <div className={clsx('flex flex-col gap-3', className)} aria-busy="true" role="status">
      <span className="sr-only">{libelle}</span>
      {Array.from({ length: lignes }, (_, i) => (
        <div key={i} className="h-5 animate-pulse rounded bg-surface-2" style={{ width: `${92 - ((i * 17) % 40)}%` }} aria-hidden="true" />
      ))}
    </div>
  );
}
