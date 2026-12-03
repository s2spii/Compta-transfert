/**
 * Contenu binaire des justificatifs (spec §6.5) : le Blob entier est chiffré en un seul paquet
 * (`iv12 ‖ AES-GCM`, données additionnelles `piecesJointes/<id>/contenu`, distinctes de celles de
 * l'enregistrement), puis découpé en morceaux de `TAILLE_MORCEAU_PIECE` octets.
 */
import { TAILLE_MORCEAU_PIECE } from '@/domaine/synchro';
import type { PieceJointe } from '@/domaine/types';
import { chiffrerOctets, dechiffrerOctets } from '@/securite/paquetSynchro';
import type { ClientApi } from './client';

/** IV (12 octets) et étiquette d'authentification (16 octets) ajoutés par le chiffrement. */
const SURCOUT_PAQUET = 12 + 16;

const aadContenu = (id: string) => `piecesJointes/${id}/contenu`;

/** Nombre de morceaux du contenu chiffré d'un justificatif de `tailleOctets` octets. */
export function nombreMorceaux(tailleOctets: number): number {
  return Math.max(1, Math.ceil((tailleOctets + SURCOUT_PAQUET) / TAILLE_MORCEAU_PIECE));
}

/** Chiffre et dépose le contenu d'un justificatif ; renvoie le nombre de morceaux envoyés. */
export async function envoyerContenuPiece(client: ClientApi, cle: CryptoKey, piece: PieceJointe, generation: number): Promise<number> {
  const paquet = await chiffrerOctets(cle, aadContenu(piece.id), new Uint8Array(await piece.contenu.arrayBuffer()));
  const morceaux = Math.max(1, Math.ceil(paquet.length / TAILLE_MORCEAU_PIECE));
  for (let i = 0; i < morceaux; i += 1) {
    await client.envoyerMorceau(piece.id, i, paquet.subarray(i * TAILLE_MORCEAU_PIECE, (i + 1) * TAILLE_MORCEAU_PIECE), generation);
  }
  return morceaux;
}

/**
 * Télécharge, recolle et déchiffre le contenu d'un justificatif. Lève `ErreurDechiffrement` si le
 * paquet est altéré ou incomplet ; les erreurs du client (réseau, API) sont relayées telles quelles.
 */
export async function telechargerContenuPiece(client: ClientApi, cle: CryptoKey, id: string, morceaux: number, typeMime: string): Promise<Blob> {
  const parties: Uint8Array[] = [];
  let total = 0;
  for (let i = 0; i < morceaux; i += 1) {
    const partie = await client.lireMorceau(id, i);
    parties.push(partie);
    total += partie.length;
  }
  const paquet = new Uint8Array(total);
  let position = 0;
  for (const partie of parties) {
    paquet.set(partie, position);
    position += partie.length;
  }
  return new Blob([await dechiffrerOctets(cle, aadContenu(id), paquet)], { type: typeMime });
}
