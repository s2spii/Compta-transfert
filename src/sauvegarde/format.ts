/**
 * Format des sauvegardes complètes (D-11), version 1.
 *
 * ```
 * { meta: MetaSauvegarde, tables: { operations: [...], depots: [...], piecesJointes: [...], … } }
 * ```
 * - JSON : les pièces jointes sont intégrées en base64 (`contenuBase64`).
 * - ZIP : `donnees.json` + `pieces-jointes/<id>-<nom>` ; chaque pièce jointe référence son
 *   fichier (`fichier`).
 * - Instantanés locaux : pièces jointes exclues (elles restent dans la base).
 * - Variante chiffrée : enveloppe `securite/chiffrement.ts` contenant l'un ou l'autre.
 *
 * La table `instantanes` n'est jamais exportée (copies locales de ces mêmes données).
 */
import type { NomTable } from '@/donnees/db';
import { TABLES } from '@/donnees/db';
import { estTypeMimeAutorise } from '@/domaine/schemas';
import type { AuditEntree, Depot, ImportLot, Journee, Operation, OutboxSynchro, Parametres, PieceJointe, ProfilImport } from '@/domaine/types';

export const FORMAT_SAUVEGARDE = 'compta-transfert-sauvegarde';
export const VERSION_FORMAT_SAUVEGARDE = 1;
/** Nom du fichier de données dans une archive ZIP. */
export const FICHIER_DONNEES_ZIP = 'donnees.json';

/**
 * Taille maximale d'un fichier de sauvegarde accepté à la restauration (200 Mo). Le fichier est
 * entièrement chargé en mémoire (puis décompressé et validé) : au-delà, un téléphone risque de
 * saturer. Une sauvegarde réelle (50 000 opérations + justificatifs) reste bien en dessous.
 */
export const TAILLE_MAX_SAUVEGARDE_OCTETS = 200 * 1024 * 1024;
export const DOSSIER_PIECES_ZIP = 'pieces-jointes/';

export type TableSauvegardee = Exclude<NomTable, 'instantanes' | 'synchro' | 'revisionsSynchro'>;

export const TABLES_SAUVEGARDEES: readonly TableSauvegardee[] = TABLES.filter((t): t is TableSauvegardee => t !== 'instantanes' && t !== 'synchro' && t !== 'revisionsSynchro');

export const LIBELLES_TABLES: Record<TableSauvegardee, string> = {
  operations: 'Opérations',
  depots: 'Dépôts',
  piecesJointes: 'Pièces jointes',
  journees: 'Journées',
  importLots: 'Lots d’import',
  profilsImport: 'Profils d’import',
  audit: 'Journal d’audit',
  outbox: 'File de synchronisation',
  parametres: 'Paramètres',
};

/** `integrees` (JSON, base64), `fichiers` (ZIP), `exclues` (instantanés locaux). */
export type ModePiecesJointes = 'integrees' | 'fichiers' | 'exclues';

export type CompteursSauvegarde = Record<TableSauvegardee, number>;

export interface MetaSauvegarde {
  format: typeof FORMAT_SAUVEGARDE;
  versionFormat: number;
  /** Version du schéma IndexedDB (Dexie) au moment de la sauvegarde. */
  versionSchema: number;
  versionApp: string;
  creeLe: string;
  /** Nom du poste qui a produit la sauvegarde. */
  poste: string;
  piecesJointes: ModePiecesJointes;
  compteurs: CompteursSauvegarde;
}

/** Pièce jointe telle qu'écrite dans le fichier (le Blob est remplacé). */
export interface PieceJointeSerialisee extends Omit<PieceJointe, 'contenu'> {
  contenuBase64?: string;
  fichier?: string;
}

/** Contenu typé de toutes les tables sauvegardées. */
export interface DonneesTables {
  operations: Operation[];
  depots: Depot[];
  piecesJointes: PieceJointe[];
  journees: Journee[];
  importLots: ImportLot[];
  profilsImport: ProfilImport[];
  audit: AuditEntree[];
  outbox: OutboxSynchro[];
  parametres: Parametres[];
}

/** Document écrit dans le fichier (JSON ou `donnees.json` du ZIP). */
export interface DocumentSauvegarde {
  meta: MetaSauvegarde;
  tables: Omit<DonneesTables, 'piecesJointes'> & { piecesJointes: PieceJointeSerialisee[] };
}

/**
 * Justificatif d'un type hors liste blanche (joint avant D-19) retypé à la lecture d'une
 * sauvegarde en `application/octet-stream` : téléchargement seul (revue K, D-16).
 */
export interface PieceRetypee {
  id: string;
  nom: string;
  typeMimeOrigine: string;
}

/** Sauvegarde lue, validée et prête à être restaurée (Blobs reconstitués). */
export interface SauvegardeValidee {
  meta: MetaSauvegarde;
  tables: DonneesTables;
  /** Justificatifs retypés à la lecture (type d'origine hors liste blanche). */
  piecesRetypees?: PieceRetypee[] | undefined;
  /**
   * SHA-256 (hexadécimal) du fichier lu (du fichier chiffré tel quel s'il l'était, du contenu de
   * l'instantané pour une copie locale). Tracé dans l'audit de la restauration (revue #9).
   */
  empreinteFichier?: string | undefined;
}

/** SHA-256 hexadécimal d'un contenu. */
export async function empreinteSha256(octets: Uint8Array<ArrayBuffer>): Promise<string> {
  const empreinte = await crypto.subtle.digest('SHA-256', octets);
  return Array.from(new Uint8Array(empreinte), (o) => o.toString(16).padStart(2, '0')).join('');
}

export function compterTables(tables: { [T in TableSauvegardee]: readonly unknown[] }): CompteursSauvegarde {
  const compteurs = {} as CompteursSauvegarde;
  for (const t of TABLES_SAUVEGARDEES) compteurs[t] = tables[t].length;
  return compteurs;
}

/**
 * Justificatifs qui ne seront disponibles qu'en téléchargement (type hors liste blanche, ou déjà
 * retypé `application/octet-stream`) : signalés à l'export et dans l'aperçu de restauration.
 */
export function compterPiecesTelechargementSeul(pieces: readonly { typeMime: string }[]): number {
  return pieces.filter((p) => !estTypeMimeAutorise(p.typeMime)).length;
}
