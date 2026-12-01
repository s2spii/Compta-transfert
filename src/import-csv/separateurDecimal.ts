/**
 * Séparateur décimal des colonnes de montants quand le profil le laisse en « automatique »
 * (revue #4, DECISIONS.md D-17).
 *
 * Une valeur isolée comme « 1,500 » ou « 1.500 » est AMBIGUË : 1,50 € ou 1 500,00 € selon la
 * convention du fichier. On ne devine donc jamais valeur par valeur : on déduit la convention de
 * TOUTE la colonne (« 12,34 » ou « 1.234,56 » prouvent la virgule ; « 250.00 » ou « 1,234.56 »
 * prouvent le point), à défaut des autres colonnes de montants du fichier. Si rien ne permet de
 * trancher, les valeurs ambiguës sont mises en erreur (« Précisez le séparateur décimal du profil »).
 */
import type { IndicesMapping } from './mapping';

export type SeparateurDecimalReel = ',' | '.';

/** Colonnes de montants soumises à la déduction. */
export const CHAMPS_MONTANT_IMPORT = ['montant', 'frais', 'commission'] as const;
export type ChampMontantImport = (typeof CHAMPS_MONTANT_IMPORT)[number];

/** Séparateur décimal déduit par colonne : `null` = indéterminé (valeurs ambiguës en erreur). */
export type SeparateursDecimaux = Partial<Record<ChampMontantImport, SeparateurDecimalReel | null>>;

/** Ce qu'une valeur dit de la convention : séparateur prouvé, valeur ambiguë, ou rien (entier). */
export type IndiceSeparateur = SeparateurDecimalReel | 'ambigu' | null;

const DECORATIONS = /[\s\u00a0\u202f\u2009'\u2019()+\-\u2212\u20ac]|eur/gi;

/** Indice apporté par une valeur de montant (texte brut de la cellule). */
export function indiceSeparateurDecimal(texte: string): IndiceSeparateur {
  const t = texte.replace(DECORATIONS, '');
  if (!/^[0-9.,]+$/.test(t) || !/\d/.test(t)) return null;
  const virgules = t.split(',').length - 1;
  const points = t.split('.').length - 1;
  if (virgules > 0 && points > 0) return t.lastIndexOf(',') > t.lastIndexOf('.') ? ',' : '.';
  if (virgules > 1) return '.'; // « 1,234,567 » : virgules de milliers ⇒ point décimal
  if (points > 1) return ','; // « 1.234.567 » : points de milliers ⇒ virgule décimale
  if (virgules === 0 && points === 0) return null;
  const separateur: SeparateurDecimalReel = virgules === 1 ? ',' : '.';
  const [entier = '', decimales = ''] = t.split(separateur);
  // Seul « 1 à 3 chiffres sans zéro en tête, séparateur, 3 chiffres » peut être un groupe de milliers.
  return /^[1-9]\d{0,2}$/.test(entier) && decimales.length === 3 ? 'ambigu' : separateur;
}

/** Vrai si la valeur se lit différemment selon le séparateur décimal (« 1,500 », « 1.500 »). */
export function estMontantAmbigu(texte: string): boolean {
  return indiceSeparateurDecimal(texte) === 'ambigu';
}

function conventionUnique(indices: ReadonlySet<SeparateurDecimalReel>): SeparateurDecimalReel | null {
  return indices.size === 1 ? [...indices][0]! : null;
}

/**
 * Séparateur décimal de chaque colonne de montant choisie, déduit de toutes ses valeurs :
 * - une seule convention prouvée dans la colonne ⇒ celle-ci ;
 * - aucune preuve dans la colonne ⇒ la convention (unique) des autres colonnes de montants ;
 * - conventions contradictoires, ou aucune preuve nulle part ⇒ `null` (pas de devinette).
 */
export function deduireSeparateursDecimaux(lignes: readonly (readonly string[])[], indices: IndicesMapping): SeparateursDecimaux {
  const parColonne = new Map<ChampMontantImport, Set<SeparateurDecimalReel>>();
  for (const champ of CHAMPS_MONTANT_IMPORT) {
    const index = indices[champ];
    if (index === undefined) continue;
    const vus = new Set<SeparateurDecimalReel>();
    for (const cellules of lignes) {
      const indice = indiceSeparateurDecimal(cellules[index] ?? '');
      if (indice === ',' || indice === '.') vus.add(indice);
    }
    parColonne.set(champ, vus);
  }
  const fichier = new Set<SeparateurDecimalReel>();
  for (const vus of parColonne.values()) for (const s of vus) fichier.add(s);

  const resultat: SeparateursDecimaux = {};
  for (const [champ, vus] of parColonne) {
    resultat[champ] = vus.size === 0 ? conventionUnique(fichier) : conventionUnique(vus);
  }
  return resultat;
}
