/**
 * Opérateurs, libellés et couleurs.
 *
 * Couleurs volontairement neutres (D-13) : aucune charte de marque (pas de jaune Western Union,
 * d'orange RIA ni de rouge MoneyGram). La couleur n'est jamais le seul indice : le libellé est
 * toujours affiché à côté.
 */
import {
  OPERATEURS,
  type Operateur,
  type StatutDepot,
  type StatutImport,
  type StatutJournee,
  type StatutOperation,
  type TypeOperation,
} from './types';

/** Ordre d'affichage canonique. */
export const OPERATEURS_ORDONNES: readonly Operateur[] = OPERATEURS;

export const LIBELLES_OPERATEUR: Readonly<Record<Operateur, string>> = {
  WU: 'Western Union',
  RIA: 'RIA',
  MG: 'MoneyGram',
};

/** Libellés courts (badges, axes de graphiques). */
export const LIBELLES_COURTS_OPERATEUR: Readonly<Record<Operateur, string>> = {
  WU: 'WU',
  RIA: 'RIA',
  MG: 'MG',
};

export interface CouleurOperateur {
  /** Référence à la variable CSS (s'adapte au mode sombre) : à utiliser dans l'UI et Recharts. */
  readonly css: string;
  /** Valeur fixe (mode clair) pour les supports hors CSS (PDF). */
  readonly hex: string;
}

export const COULEURS_OPERATEUR: Readonly<Record<Operateur, CouleurOperateur>> = {
  WU: { css: 'var(--color-op-wu)', hex: '#2f6f8f' }, // bleu pétrole
  RIA: { css: 'var(--color-op-ria)', hex: '#5f7a2e' }, // vert olive
  MG: { css: 'var(--color-op-mg)', hex: '#7d4e8f' }, // prune
};

export const LIBELLES_TYPE: Readonly<Record<TypeOperation, string>> = {
  ENVOI: 'Envoi',
  RECEPTION: 'Réception',
};

export const LIBELLES_STATUT_OPERATION: Readonly<Record<StatutOperation, string>> = {
  brouillon: 'Brouillon',
  validee: 'Validée',
  annulee: 'Annulée',
};

export const LIBELLES_STATUT_DEPOT: Readonly<Record<StatutDepot, string>> = {
  valide: 'Validé',
  annule: 'Annulé',
};

export const LIBELLES_STATUT_JOURNEE: Readonly<Record<StatutJournee, string>> = {
  ouverte: 'Ouverte',
  cloturee: 'Clôturée',
};

export const LIBELLES_STATUT_IMPORT: Readonly<Record<StatutImport, string>> = {
  brouillon: 'Brouillon',
  valide: 'Validé',
  annule: 'Annulé',
};

export function estOperateur(valeur: unknown): valeur is Operateur {
  return typeof valeur === 'string' && (OPERATEURS as readonly string[]).includes(valeur);
}

export function libelleOperateur(operateur: Operateur): string {
  return LIBELLES_OPERATEUR[operateur];
}

/** Préfixe d'affichage d'un compte masqué. */
export const PREFIXE_COMPTE_MASQUE = '•••• ';

/**
 * Ne conserve que les 4 derniers caractères alphanumériques d'un numéro de compte (D-12) :
 * `masquerCompte('FR76 3000 … 185')` → `'•••• 0185'`. Idempotent.
 */
export function masquerCompte(saisie: string | undefined | null): string | undefined {
  if (!saisie) return undefined;
  const alphanumerique = saisie.replace(/[^0-9a-z]/gi, '').toUpperCase();
  if (alphanumerique === '') return undefined;
  return `${PREFIXE_COMPTE_MASQUE}${alphanumerique.slice(-4)}`;
}
