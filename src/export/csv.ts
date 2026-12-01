/**
 * Export CSV conforme à D-10 : séparateur `;`, UTF-8 avec BOM, virgule décimale,
 * dates `JJ/MM/AAAA HH:mm`, en-têtes français, protection contre l'injection de formules.
 */
import { formaterDateHeure, formaterJour } from '@/domaine/dates';
import { centimesVersTexteDecimal, formaterMontant } from '@/domaine/montants';

export const BOM = '\ufeff';
export const SEPARATEUR_CSV = ';';
export const FIN_DE_LIGNE_CSV = '\r\n';

/**
 * Type d'une colonne : détermine le formatage.
 * - `texte` (défaut) : protégé contre l'injection de formules ;
 * - `montant` : centimes → « 1234,56 » (CSV) ou « 1 234,56 € » (PDF) ;
 * - `dateHeure` : ISO → « 01/12/2026 14:05 » ; `jour` : « 2026-12-01 » → « 01/12/2026 » ;
 * - `nombre` : entier tel quel.
 */
export type TypeColonne = 'texte' | 'montant' | 'dateHeure' | 'jour' | 'nombre';

export type ValeurCellule = string | number | null | undefined;

/** Définition d'une colonne partagée par les exports CSV et PDF. */
export interface ColonneExport<T> {
  entete: string;
  type?: TypeColonne;
  valeur: (ligne: T) => ValeurCellule;
  /** Alignement dans le PDF (défaut : droite pour montants et nombres, gauche sinon). */
  alignement?: 'gauche' | 'droite' | 'centre';
}

const DEBUTS_DANGEREUX = ['=', '+', '-', '@', '\t', '\r'];

/** Préfixe d'une apostrophe les textes qu'un tableur interpréterait comme une formule. */
export function protegerFormule(texte: string): string {
  return DEBUTS_DANGEREUX.some((d) => texte.startsWith(d)) ? `'${texte}` : texte;
}

/** Remplace les caractères absents de l'encodage WinAnsi des polices standard de jsPDF. */
export function texteCompatiblePdf(texte: string): string {
  return texte.replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/\u2212/g, '-');
}

/** Formate une valeur selon le type de colonne et la cible. */
export function formaterCellule(valeur: ValeurCellule, type: TypeColonne = 'texte', cible: 'csv' | 'pdf' = 'csv'): string {
  if (valeur === null || valeur === undefined || valeur === '') return '';
  switch (type) {
    case 'montant': {
      const centimes = Number(valeur);
      return cible === 'csv' ? centimesVersTexteDecimal(centimes) : texteCompatiblePdf(formaterMontant(centimes));
    }
    case 'dateHeure':
      return formaterDateHeure(String(valeur));
    case 'jour':
      return formaterJour(String(valeur));
    case 'nombre':
      return String(valeur);
    case 'texte':
      return cible === 'csv' ? protegerFormule(String(valeur)) : texteCompatiblePdf(String(valeur));
  }
}

function echapperCsv(cellule: string): string {
  return /[;"\r\n]/.test(cellule) ? `"${cellule.replace(/"/g, '""')}"` : cellule;
}

/** Génère le texte CSV (avec BOM par défaut). */
export function genererCsv<T>(
  colonnes: readonly ColonneExport<T>[],
  lignes: readonly T[],
  options: { bom?: boolean } = {},
): string {
  const entete = colonnes.map((c) => echapperCsv(protegerFormule(c.entete))).join(SEPARATEUR_CSV);
  const corps = lignes.map((ligne) =>
    colonnes.map((c) => echapperCsv(formaterCellule(c.valeur(ligne), c.type, 'csv'))).join(SEPARATEUR_CSV),
  );
  return (options.bom === false ? '' : BOM) + [entete, ...corps].join(FIN_DE_LIGNE_CSV);
}

/** Génère un Blob CSV prêt à télécharger. */
export function genererBlobCsv<T>(colonnes: readonly ColonneExport<T>[], lignes: readonly T[]): Blob {
  return new Blob([genererCsv(colonnes, lignes)], { type: 'text/csv;charset=utf-8' });
}
