/**
 * Outils purs des écrans de dépôts : répartition entre opérateurs, validation du justificatif,
 * raccourcis de période et phrase d'explication des écarts.
 */
import { aujourdhui, debutMois, debutSemaine, finMois, finSemaine, type Jour, type Periode } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR } from '@/domaine/operateurs';
import { estTypeMimeAutorise, MESSAGE_TYPE_PIECE_JOINTE, TAILLE_MAX_PIECE_JOINTE_OCTETS } from '@/domaine/schemas';
import type { Operateur } from '@/domaine/types';

/** Montant saisi pour chaque opérateur dans le mode « plusieurs opérateurs ». */
export type PartsSaisies = Record<Operateur, number | null>;

export function partsVides(): PartsSaisies {
  return { WU: null, RIA: null, MG: null };
}

export function sommeParts(parts: PartsSaisies): number {
  return (parts.WU ?? 0) + (parts.RIA ?? 0) + (parts.MG ?? 0);
}

/** Reste à répartir : positif = il manque, négatif = trop réparti. */
export function resteARepartir(totalCentimes: number | null, parts: PartsSaisies): number {
  return (totalCentimes ?? 0) - sommeParts(parts);
}

/** Message d'erreur si la répartition multiple n'est pas valide, sinon `undefined`. */
export function erreurRepartition(totalCentimes: number | null, parts: PartsSaisies, devise = 'EUR'): string | undefined {
  if (totalCentimes === null) return undefined;
  const lignes = (Object.keys(parts) as Operateur[]).filter((o) => (parts[o] ?? 0) > 0);
  if (lignes.length === 0) return 'Indiquez le montant de chaque opérateur concerné.';
  const reste = resteARepartir(totalCentimes, parts);
  if (reste > 0) return `Il reste ${formaterMontant(reste, devise)} à répartir.`;
  if (reste < 0) return `La répartition dépasse le montant du dépôt de ${formaterMontant(-reste, devise)}.`;
  return undefined;
}

/** Lignes de répartition à enregistrer pour le mode « plusieurs opérateurs » (parts non nulles). */
export function lignesRepartition(parts: PartsSaisies): { operateur: Operateur; montantCentimes: number }[] {
  return (Object.keys(parts) as Operateur[])
    .filter((o) => (parts[o] ?? 0) > 0)
    .map((operateur) => ({ operateur, montantCentimes: parts[operateur] ?? 0 }));
}

/** Convertit une répartition enregistrée en parts de formulaire. */
export function partsDepuisRepartition(repartition: readonly { operateur: Operateur; montantCentimes: number }[]): PartsSaisies {
  const parts = partsVides();
  for (const l of repartition) parts[l.operateur] = (parts[l.operateur] ?? 0) + l.montantCentimes;
  return parts;
}

/** Vérifie un justificatif avant envoi : photo (JPEG, PNG, WebP, HEIC/HEIF) ou PDF, 10 Mo maximum. */
export function erreurPieceJointe(fichier: Pick<File, 'type' | 'size'>): string | undefined {
  if (!estTypeMimeAutorise(fichier.type)) return `Ce fichier n’est pas accepté. ${MESSAGE_TYPE_PIECE_JOINTE}.`;
  if (fichier.size > TAILLE_MAX_PIECE_JOINTE_OCTETS) {
    return `Ce fichier est trop lourd (${formaterTaille(fichier.size)}). La taille maximale est de ${formaterTaille(TAILLE_MAX_PIECE_JOINTE_OCTETS)}.`;
  }
  return undefined;
}

export function formaterTaille(octets: number): string {
  if (octets < 1024) return `${octets} o`;
  if (octets < 1024 * 1024) return `${Math.round(octets / 1024)} Ko`;
  return `${(octets / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
}

export type RaccourciPeriode = 'jour' | 'semaine' | 'mois';

export const LIBELLES_RACCOURCI: Record<RaccourciPeriode, string> = { jour: 'Aujourd’hui', semaine: 'Cette semaine', mois: 'Ce mois-ci' };

export function periodeRaccourci(raccourci: RaccourciPeriode, jour: Jour = aujourdhui()): Periode {
  if (raccourci === 'jour') return { debut: jour, fin: jour };
  if (raccourci === 'semaine') return { debut: debutSemaine(jour), fin: finSemaine(jour) };
  return { debut: debutMois(jour), fin: finMois(jour) };
}

/**
 * Explication de l'écart (déposé − attendu) en langage simple.
 * Écart négatif : il manque des dépôts ; positif : trop déposé.
 */
export function expliquerEcart(operateur: Operateur | null, ecartCentimes: number, devise = 'EUR'): string {
  const sujet = operateur ? `pour ${LIBELLES_OPERATEUR[operateur]}` : 'au total';
  if (ecartCentimes === 0) return `Rien à signaler ${sujet} : les dépôts correspondent aux mouvements attendus.`;
  if (ecartCentimes < 0) return `Il manque ${formaterMontant(-ecartCentimes, devise)} de dépôts ${sujet} sur la période.`;
  return `Il y a ${formaterMontant(ecartCentimes, devise)} de dépôts en trop ${sujet} sur la période.`;
}
