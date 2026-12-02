/**
 * Clés du compte de synchronisation. Le mot de passe ne quitte jamais l'appareil :
 * PBKDF2-SHA-256 en tire un secret de 256 bits, que HKDF-SHA-256 sépare en deux clés
 * indépendantes — une « clé de connexion » envoyée au serveur (qui ne peut rien en déduire
 * sur la clé d'emballage) et une « clé d'emballage » qui protège la clé de données.
 * La clé de données, aléatoire, chiffre les enregistrements ; le serveur ne la voit qu'emballée.
 */
import { depuisBase64, octetsAleatoires, versBase64 } from './base64';
import { ErreurDechiffrement } from './chiffrement';

const INFO_CONNEXION = 'compta-transfert/connexion';
const INFO_EMBALLAGE = 'compta-transfert/emballage';
const AAD_CLE_DONNEES = new TextEncoder().encode('compta-transfert/cle-donnees');
const TAILLE_IV = 12;
const TAILLE_CLE_DONNEES = 32;
const ALPHABET_CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export interface ClesCompte {
  /** Secret d'authentification (base64, 32 octets) envoyé au serveur à la place du mot de passe. */
  cleConnexion: string;
  /** Clé AES-GCM 256 non extractible qui emballe la clé de données. */
  cleEmballage: CryptoKey;
}

/** Dérive les clés du compte à partir du mot de passe (PBKDF2 puis HKDF, séparation de domaines). */
export async function deriverClesCompte(motDePasse: string, sel: Uint8Array<ArrayBuffer>, iterations: number): Promise<ClesCompte> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(motDePasse), 'PBKDF2', false, ['deriveBits']);
  const maitre = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sel, iterations }, base, 256);
  const hkdf = await crypto.subtle.importKey('raw', maitre, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const parametres = (info: string): HkdfParams => ({
    name: 'HKDF',
    hash: 'SHA-256',
    salt: new Uint8Array(0),
    info: new TextEncoder().encode(info),
  });
  const connexion = await crypto.subtle.deriveBits(parametres(INFO_CONNEXION), hkdf, 256);
  const cleEmballage = await crypto.subtle.deriveKey(
    parametres(INFO_EMBALLAGE),
    hkdf,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  return { cleConnexion: versBase64(new Uint8Array(connexion)), cleEmballage };
}

/** Clé de données brute (32 octets aléatoires). */
export function genererCleDonnees(): Uint8Array<ArrayBuffer> {
  return octetsAleatoires(TAILLE_CLE_DONNEES);
}

/** Importe la clé de données brute en clé AES-GCM non extractible. */
export function importerCleDonnees(brute: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', brute, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Emballe la clé de données : base64(iv ‖ AES-GCM(brute)). */
export async function emballerCleDonnees(brute: Uint8Array<ArrayBuffer>, cleEmballage: CryptoKey): Promise<string> {
  const iv = octetsAleatoires(TAILLE_IV);
  const chiffre = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD_CLE_DONNEES }, cleEmballage, brute));
  const sortie = new Uint8Array(TAILLE_IV + chiffre.length);
  sortie.set(iv);
  sortie.set(chiffre, TAILLE_IV);
  return versBase64(sortie);
}

/** Déballe la clé de données. Lève `ErreurDechiffrement` si la clé d'emballage (donc le mot de passe) est fausse. */
export async function deballerCleDonnees(emballee: string, cleEmballage: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  try {
    const octets = depuisBase64(emballee);
    const clair = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: octets.slice(0, TAILLE_IV), additionalData: AAD_CLE_DONNEES },
      cleEmballage,
      octets.slice(TAILLE_IV),
    );
    return new Uint8Array(clair);
  } catch {
    throw new ErreurDechiffrement('Mot de passe incorrect.');
  }
}

/** Code de secours : 25 caractères base32 Crockford (125 bits) en 5 groupes de 5 séparés par « - ». */
export function genererCodeSecours(): string {
  // 256 est un multiple de 32 : `% 32` n'introduit aucun biais.
  const caracteres = Array.from(octetsAleatoires(25), (o) => ALPHABET_CROCKFORD[o % 32]);
  const groupes: string[] = [];
  for (let i = 0; i < 25; i += 5) groupes.push(caracteres.slice(i, i + 5).join(''));
  return groupes.join('-');
}

/** Normalise une saisie : majuscules, sans espaces ni tirets, `O` → `0`, `I`/`L` → `1`. */
export function normaliserCodeSecours(saisie: string): string {
  return saisie
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}
