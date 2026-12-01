/**
 * Pièces jointes (justificatifs de dépôt) : photos (JPEG, PNG, WebP, HEIC/HEIF) ou PDF, 10 Mo
 * maximum, stockées en Blob. Tout autre type (SVG, HTML…) est refusé (revue #17).
 */
import { schemaNouvellePieceJointe, TAILLE_MAX_PIECE_JOINTE_OCTETS, TYPES_MIME_PIECE_JOINTE } from '@/domaine/schemas';
import type { PieceJointe } from '@/domaine/types';
import { ecrireOutbox, genererId, validerOuLever } from './commun';
import { db } from './db';

export { TAILLE_MAX_PIECE_JOINTE_OCTETS };

/** Types acceptés par le champ de fichier (`<input accept>`) : liste blanche (revue #17). */
export const TYPES_PIECE_JOINTE_ACCEPTES = TYPES_MIME_PIECE_JOINTE.join(',');
/** Types acceptés par la prise de photo (caméra). */
export const TYPES_PHOTO_ACCEPTES = TYPES_MIME_PIECE_JOINTE.filter((t) => t.startsWith('image/')).join(',');

function nomDuFichier(fichier: Blob, nom?: string): string {
  if (nom) return nom;
  return 'name' in fichier && typeof fichier.name === 'string' && fichier.name !== '' ? fichier.name : 'piece-jointe';
}

/**
 * Construit et valide une pièce jointe (sans l'écrire). Lève `ErreurValidation` si le fichier
 * n'est ni une image ni un PDF, ou dépasse 10 Mo.
 */
export function preparerPieceJointe(fichier: Blob, nom?: string, maintenant: string = new Date().toISOString()): PieceJointe {
  return validerOuLever(schemaNouvellePieceJointe, {
    id: genererId(),
    nom: nomDuFichier(fichier, nom),
    typeMime: fichier.type,
    tailleOctets: fichier.size,
    contenu: fichier,
    creeLe: maintenant,
  });
}

/** Ajoute une pièce jointe seule (le dépôt la référence ensuite via `pieceJointeId`). */
export async function ajouterPieceJointe(fichier: Blob, nom?: string): Promise<PieceJointe> {
  const pj = preparerPieceJointe(fichier, nom);
  await db.transaction('rw', [db.piecesJointes, db.outbox], async () => {
    await db.piecesJointes.add(pj);
    await ecrireOutbox({ maintenant: pj.creeLe }, 'piece_jointe', pj.id, 'upsert', 1);
  });
  return pj;
}

export async function obtenirPieceJointe(id: string): Promise<PieceJointe | undefined> {
  return db.piecesJointes.get(id);
}

export async function supprimerPieceJointe(id: string): Promise<void> {
  await db.transaction('rw', [db.piecesJointes, db.outbox], async () => {
    await db.piecesJointes.delete(id);
    await ecrireOutbox({ maintenant: new Date().toISOString() }, 'piece_jointe', id, 'delete', 1);
  });
}
