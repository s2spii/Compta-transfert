/**
 * Badges : pastilles d'information (non interactives).
 */
import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import {
  LIBELLES_COURTS_OPERATEUR,
  LIBELLES_OPERATEUR,
  LIBELLES_STATUT_DEPOT,
  LIBELLES_STATUT_IMPORT,
  LIBELLES_STATUT_JOURNEE,
  LIBELLES_STATUT_OPERATION,
} from '@/domaine/operateurs';
import type { Operateur, StatutDepot, StatutImport, StatutJournee, StatutOperation } from '@/domaine/types';

export type TonBadge = 'neutre' | 'bic' | 'succes' | 'attention' | 'critique';

const TONS: Record<TonBadge, string> = {
  neutre: 'bg-surface-2 text-encre-douce',
  bic: 'bg-bic-clair text-bic',
  succes: 'bg-succes-fond text-succes',
  attention: 'bg-attention-fond text-attention',
  critique: 'bg-critique-fond text-critique',
};

export interface ProprietesBadge {
  ton?: TonBadge;
  icone?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function Badge({ ton = 'neutre', icone, className, children }: ProprietesBadge) {
  return (
    <span className={clsx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-sm font-semibold whitespace-nowrap', TONS[ton], className)}>
      {icone}
      {children}
    </span>
  );
}

/** Classes Tailwind des couleurs d'opérateur (chaînes statiques pour la génération CSS). */
export const FONDS_OPERATEUR: Record<Operateur, string> = { WU: 'bg-op-wu', RIA: 'bg-op-ria', MG: 'bg-op-mg' };
export const TEXTES_OPERATEUR: Record<Operateur, string> = { WU: 'text-op-wu', RIA: 'text-op-ria', MG: 'text-op-mg' };
export const BORDURES_OPERATEUR: Record<Operateur, string> = { WU: 'border-op-wu', RIA: 'border-op-ria', MG: 'border-op-mg' };

export interface ProprietesBadgeOperateur {
  operateur: Operateur;
  /** `court` : « WU » ; `long` : « Western Union ». */
  format?: 'court' | 'long';
  className?: string;
}

/** Opérateur : carré de couleur neutre + libellé (la couleur n'est jamais le seul indice). */
export function BadgeOperateur({ operateur, format = 'court', className }: ProprietesBadgeOperateur) {
  return (
    <span className={clsx('inline-flex items-center gap-1.5 font-semibold whitespace-nowrap', className)}>
      <span className={clsx('size-2.5 shrink-0 rounded-[3px]', FONDS_OPERATEUR[operateur])} aria-hidden="true" />
      {format === 'long' ? LIBELLES_OPERATEUR[operateur] : <abbr title={LIBELLES_OPERATEUR[operateur]} className="no-underline">{LIBELLES_COURTS_OPERATEUR[operateur]}</abbr>}
    </span>
  );
}

type ProprietesBadgeStatut =
  | { entite: 'operation'; statut: StatutOperation }
  | { entite: 'depot'; statut: StatutDepot }
  | { entite: 'journee'; statut: StatutJournee }
  | { entite: 'import'; statut: StatutImport };

const TON_STATUT: Record<string, TonBadge> = {
  brouillon: 'attention',
  validee: 'succes',
  valide: 'succes',
  annulee: 'neutre',
  annule: 'neutre',
  ouverte: 'neutre',
  cloturee: 'bic',
};

/** Statut d'une opération, d'un dépôt, d'une journée ou d'un lot d'import. */
export function BadgeStatut(props: ProprietesBadgeStatut & { className?: string }) {
  const libelle =
    props.entite === 'operation'
      ? LIBELLES_STATUT_OPERATION[props.statut]
      : props.entite === 'depot'
        ? LIBELLES_STATUT_DEPOT[props.statut]
        : props.entite === 'journee'
          ? LIBELLES_STATUT_JOURNEE[props.statut]
          : LIBELLES_STATUT_IMPORT[props.statut];
  return (
    <Badge ton={TON_STATUT[props.statut] ?? 'neutre'} {...(props.className ? { className: props.className } : {})}>
      {libelle}
    </Badge>
  );
}
