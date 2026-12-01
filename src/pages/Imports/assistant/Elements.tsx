/**
 * Éléments de l'assistant : barre d'étapes, indicateur de travail, zone de dépôt, bandeaux.
 */
import { clsx } from 'clsx';
import { useId, useState, type DragEvent, type ReactNode } from 'react';
import { IconeAlerte, IconeFermer, IconeImport, IconeInfo, IconeValide } from '@/ui/icones';
import { ETAPES, rangEtape, type Etape, type Travail } from './useAssistantImport';

// ─── Barre d'étapes ─────────────────────────────────────────────────────────

export interface ProprietesBarreEtapes {
  etape: Etape;
  /** Étape la plus avancée accessible (on peut revenir en arrière jusqu'à elle). */
  atteinte: Etape;
  verrouillee: boolean;
  onAller: (etape: Etape) => void;
}

export function BarreEtapes({ etape, atteinte, verrouillee, onAller }: ProprietesBarreEtapes) {
  const rang = rangEtape(etape);
  const rangAtteint = rangEtape(atteinte);
  const courante = ETAPES[rang];
  return (
    <nav aria-label="Étapes de l’import" className="mb-5">
      <ol className="flex items-center gap-1 sm:gap-2">
        {ETAPES.map((e, i) => {
          const active = i === rang;
          const faite = i < rang;
          const accessible = !verrouillee && !active && i <= rangAtteint && e.id !== 'resultat';
          const pastille = (
            <span
              className={clsx(
                'chiffres inline-flex size-8 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold',
                active && 'border-bic bg-bic text-sur-bic',
                faite && !active && 'border-bic bg-bic-clair text-bic',
                !active && !faite && 'border-trait-fort text-encre-douce',
              )}
              aria-hidden="true"
            >
              {faite ? <IconeValide taille={16} /> : i + 1}
            </span>
          );
          const libelle = <span className={clsx('hidden text-sm font-semibold sm:inline', active ? 'text-encre' : 'text-encre-douce')}>{e.libelle}</span>;
          return (
            <li key={e.id} className="flex min-w-0 flex-1 items-center gap-1 sm:gap-2" {...(active ? { 'aria-current': 'step' as const } : {})}>
              {accessible ? (
                <button
                  type="button"
                  onClick={() => onAller(e.id)}
                  className="inline-flex min-h-11 items-center gap-2 rounded-bouton pr-1 hover:bg-surface-2"
                  aria-label={`Revenir à l’étape ${i + 1} : ${e.libelle}`}
                >
                  {pastille}
                  {libelle}
                </button>
              ) : (
                <span className="inline-flex min-h-11 items-center gap-2">
                  {pastille}
                  {libelle}
                  <span className="sr-only">
                    Étape {i + 1} : {e.libelle}
                    {active ? ' (en cours)' : faite ? ' (terminée)' : ''}
                  </span>
                </span>
              )}
              {i < ETAPES.length - 1 ? <span className={clsx('h-0.5 min-w-2 flex-1 rounded', faite ? 'bg-bic' : 'bg-trait')} aria-hidden="true" /> : null}
            </li>
          );
        })}
      </ol>
      <p className="mt-1 text-sm font-semibold text-encre-douce sm:hidden" aria-hidden="true">
        Étape {rang + 1} sur {ETAPES.length} : {courante?.libelle}
      </p>
    </nav>
  );
}

// ─── Travail en cours ───────────────────────────────────────────────────────

export function IndicateurTravail({ travail }: { travail: Travail | null }) {
  const pourcentage = travail?.avancement === null || travail?.avancement === undefined ? null : Math.round(travail.avancement * 100);
  return (
    <div aria-live="polite" className="min-h-0">
      {travail ? (
        <div className="mb-4 flex flex-col gap-2 rounded-carte border border-trait bg-surface px-4 py-3" role="status">
          <p className="flex items-center gap-2 font-semibold">
            <span className="size-4 animate-spin rounded-full border-2 border-bic border-r-transparent" aria-hidden="true" />
            {travail.libelle}
            {pourcentage !== null ? <span className="chiffres text-encre-douce">{pourcentage} %</span> : null}
          </p>
          {pourcentage !== null ? (
            <progress className="h-2 w-full accent-[var(--bic)]" max={100} value={pourcentage} aria-label={travail.libelle} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ─── Bandeaux ───────────────────────────────────────────────────────────────

export type TonBandeau = 'info' | 'attention' | 'critique' | 'succes';

const STYLES_BANDEAU: Record<TonBandeau, string> = {
  info: 'border-bic/40 bg-bic-clair text-encre',
  attention: 'border-attention/50 bg-attention-fond text-encre',
  critique: 'border-critique/50 bg-critique-fond text-encre',
  succes: 'border-succes/50 bg-succes-fond text-encre',
};

const ICONES_BANDEAU: Record<TonBandeau, ReactNode> = {
  info: <IconeInfo className="mt-0.5 shrink-0 text-bic" />,
  attention: <IconeAlerte className="mt-0.5 shrink-0 text-attention" />,
  critique: <IconeAlerte className="mt-0.5 shrink-0 text-critique" />,
  succes: <IconeValide className="mt-0.5 shrink-0 text-succes" />,
};

export function Bandeau({
  ton = 'info',
  titre,
  children,
  role,
  onFermer,
  className,
}: {
  ton?: TonBandeau;
  titre?: ReactNode;
  children?: ReactNode;
  role?: 'alert' | 'status';
  onFermer?: () => void;
  className?: string;
}) {
  return (
    <div role={role} className={clsx('flex items-start gap-3 rounded-carte border px-4 py-3', STYLES_BANDEAU[ton], className)}>
      {ICONES_BANDEAU[ton]}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {titre ? <p className="font-semibold">{titre}</p> : null}
        {children ? <div className="text-[0.9375rem]">{children}</div> : null}
      </div>
      {onFermer ? (
        <button type="button" onClick={onFermer} aria-label="Fermer le message" className="-mr-2 -mt-1 inline-flex size-11 shrink-0 items-center justify-center rounded-bouton hover:bg-surface/60">
          <IconeFermer taille={18} />
        </button>
      ) : null}
    </div>
  );
}

// ─── Zone de dépôt ──────────────────────────────────────────────────────────

export const TYPES_FICHIER_ACCEPTES = '.csv,.txt,text/csv';

export interface ProprietesZoneDepot {
  onFichier: (fichier: File) => void;
  desactivee?: boolean;
}

/**
 * Zone de glisser-déposer accessible : c'est le libellé d'un `<input type="file">` (masqué
 * visuellement mais focalisable) ; Entrée ou Espace ouvre le sélecteur de fichiers.
 */
export function ZoneDepot({ onFichier, desactivee = false }: ProprietesZoneDepot) {
  const id = useId();
  const [survol, setSurvol] = useState(false);
  const surDepot = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setSurvol(false);
    const fichier = e.dataTransfer.files[0];
    if (fichier && !desactivee) onFichier(fichier);
  };
  return (
    <label
      htmlFor={id}
      onDragOver={(e) => {
        e.preventDefault();
        if (!survol) setSurvol(true);
      }}
      onDragLeave={() => setSurvol(false)}
      onDrop={surDepot}
      className={clsx(
        'flex cursor-pointer flex-col items-center justify-center gap-3 rounded-carte border-2 border-dashed px-5 py-10 text-center transition-colors duration-150',
        'has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-bic',
        survol ? 'border-bic bg-bic-clair' : 'border-trait-fort bg-surface hover:bg-surface-2',
        desactivee && 'pointer-events-none opacity-60',
      )}
    >
      <IconeImport taille={36} className="text-bic" />
      <span className="text-lg font-bold">Déposez ici le fichier de l’opérateur</span>
      <span className="text-encre-douce">ou</span>
      <span className="inline-flex min-h-11 items-center rounded-bouton bg-bic px-5 font-semibold text-sur-bic">Choisir un fichier</span>
      <span className="text-sm text-encre-douce">Fichier CSV ou texte (.csv, .txt), 20 Mo au maximum.</span>
      <input
        id={id}
        type="file"
        accept={TYPES_FICHIER_ACCEPTES}
        className="sr-only"
        disabled={desactivee}
        onChange={(e) => {
          const fichier = e.target.files?.[0];
          e.target.value = '';
          if (fichier) onFichier(fichier);
        }}
      />
    </label>
  );
}
