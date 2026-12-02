/**
 * Paquets chiffrés échangés avec le serveur de synchronisation (le serveur ne voit que du chiffré).
 *
 * - Enregistrement : base64(0x01 ‖ iv12 ‖ AES-GCM(gzip(JSON))), données additionnelles
 *   `${table}/${id}` : un paquet déplacé vers une autre ligne ne se déchiffre plus.
 * - Octets bruts (morceaux de pièces jointes) : iv12 ‖ AES-GCM, avec des données additionnelles au choix.
 * Toute erreur de lecture ou d'authentification lève `ErreurDechiffrement`.
 */
import type { TableSynchro } from '../domaine/synchro';
import { depuisBase64, octetsAleatoires, versBase64 } from './base64';
import { ErreurDechiffrement } from './chiffrement';

const VERSION_PAQUET = 1;
const TAILLE_IV = 12;
const TAILLE_ETIQUETTE = 16;

async function enOctets(flux: ReadableStream<Uint8Array>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(flux).arrayBuffer());
}

function compresser(octets: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return enOctets(new Blob([octets]).stream().pipeThrough(new CompressionStream('gzip')));
}

function decompresser(octets: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return enOctets(new Blob([octets]).stream().pipeThrough(new DecompressionStream('gzip')));
}

const aadEnregistrement = (table: TableSynchro, id: string) => `${table}/${id}`;

/** Chiffre des octets : `iv12 ‖ AES-GCM`. */
export async function chiffrerOctets(cle: CryptoKey, aad: string, octets: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const iv = octetsAleatoires(TAILLE_IV);
  const chiffre = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) }, cle, octets));
  const sortie = new Uint8Array(TAILLE_IV + chiffre.length);
  sortie.set(iv);
  sortie.set(chiffre, TAILLE_IV);
  return sortie;
}

/** Déchiffre un paquet `iv12 ‖ AES-GCM`. Lève `ErreurDechiffrement` s'il est altéré, mal adressé ou chiffré avec une autre clé. */
export async function dechiffrerOctets(cle: CryptoKey, aad: string, paquet: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  if (paquet.length < TAILLE_IV + TAILLE_ETIQUETTE) throw new ErreurDechiffrement('Paquet de synchronisation illisible.');
  try {
    const clair = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: paquet.slice(0, TAILLE_IV), additionalData: new TextEncoder().encode(aad) },
      cle,
      paquet.slice(TAILLE_IV),
    );
    return new Uint8Array(clair);
  } catch {
    throw new ErreurDechiffrement('Paquet de synchronisation illisible ou altéré.');
  }
}

/** Chiffre un enregistrement : JSON → gzip → AES-GCM, préfixé de la version, en base64. */
export async function chiffrerEnregistrement(cle: CryptoKey, table: TableSynchro, id: string, valeur: unknown): Promise<string> {
  const compresse = await compresser(new TextEncoder().encode(JSON.stringify(valeur)));
  const chiffre = await chiffrerOctets(cle, aadEnregistrement(table, id), compresse);
  const sortie = new Uint8Array(1 + chiffre.length);
  sortie[0] = VERSION_PAQUET;
  sortie.set(chiffre, 1);
  return versBase64(sortie);
}

/** Déchiffre un enregistrement. Lève `ErreurDechiffrement` pour toute anomalie (clé, adresse, version, contenu). */
export async function dechiffrerEnregistrement(cle: CryptoKey, table: TableSynchro, id: string, contenu: string): Promise<unknown> {
  let octets: Uint8Array<ArrayBuffer>;
  try {
    octets = depuisBase64(contenu);
  } catch {
    throw new ErreurDechiffrement('Paquet de synchronisation illisible (encodage invalide).');
  }
  if (octets[0] !== VERSION_PAQUET) throw new ErreurDechiffrement('Version de paquet de synchronisation non prise en charge.');
  const compresse = await dechiffrerOctets(cle, aadEnregistrement(table, id), octets.slice(1));
  try {
    return JSON.parse(new TextDecoder().decode(await decompresser(compresse)));
  } catch {
    throw new ErreurDechiffrement('Paquet de synchronisation illisible.');
  }
}
