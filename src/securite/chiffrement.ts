/**
 * Chiffrement des sauvegardes (D-11) : AES-GCM 256 bits, clé dérivée du mot de passe par
 * PBKDF2-SHA-256 (310 000 itérations), sel de 16 octets et IV de 12 octets aléatoires.
 *
 * Le résultat est une enveloppe JSON versionnée (champs binaires en base64). L'en-tête
 * (format, version, kdf, itérations, algorithme, contenu) est authentifié comme « données
 * additionnelles » AES-GCM : toute modification de l'en-tête ou des données fait échouer
 * le déchiffrement.
 */
import { z } from 'zod';
import { ErreurMetier, ErreurValidation } from '@/donnees/erreurs';
import { depuisBase64, octetsAleatoires, versBase64 } from './base64';

export const FORMAT_CHIFFRE = 'compta-transfert-chiffre';
export const VERSION_CHIFFREMENT = 1;
export const ITERATIONS_CHIFFREMENT = 310_000;
/** Bornes acceptées à la lecture d'un fichier (un fichier piégé ne doit pas bloquer l'appareil). */
const ITERATIONS_MIN = 100_000;
const ITERATIONS_MAX = 5_000_000;
const TAILLE_SEL = 16;
const TAILLE_IV = 12;

/** Nature du contenu chiffré (pour savoir comment le relire après déchiffrement). */
export type ContenuChiffre = 'json' | 'zip';

export interface EnveloppeChiffree {
  format: typeof FORMAT_CHIFFRE;
  version: typeof VERSION_CHIFFREMENT;
  kdf: 'PBKDF2-SHA-256';
  iterations: number;
  algorithme: 'AES-GCM-256';
  contenu: ContenuChiffre;
  /** Sel PBKDF2 (base64). */
  sel: string;
  /** Vecteur d'initialisation AES-GCM (base64). */
  iv: string;
  /** Données chiffrées + étiquette d'authentification (base64). */
  donnees: string;
}

/** Fichier chiffré illisible : mot de passe incorrect ou fichier altéré. */
export class ErreurDechiffrement extends ErreurMetier {
  constructor(message = 'Mot de passe incorrect, ou fichier de sauvegarde altéré.') {
    super('validation', message);
    this.name = 'ErreurDechiffrement';
  }
}

const base64 = z.string().min(1).regex(/^[A-Za-z0-9+/]+={0,2}$/, { error: 'Base64 attendu' });

const schemaEnveloppe = z.object({
  format: z.literal(FORMAT_CHIFFRE),
  version: z.literal(VERSION_CHIFFREMENT),
  kdf: z.literal('PBKDF2-SHA-256'),
  iterations: z.int().min(ITERATIONS_MIN).max(ITERATIONS_MAX),
  algorithme: z.literal('AES-GCM-256'),
  contenu: z.enum(['json', 'zip']),
  sel: base64,
  iv: base64,
  donnees: base64,
});

/** Vrai si l'objet ressemble à une enveloppe chiffrée (sans validation complète). */
export function estEnveloppeChiffree(valeur: unknown): boolean {
  return typeof valeur === 'object' && valeur !== null && (valeur as { format?: unknown }).format === FORMAT_CHIFFRE;
}

/** Valide une enveloppe lue depuis un fichier. Lève une `ErreurValidation` explicite sinon. */
export function lireEnveloppe(valeur: unknown): EnveloppeChiffree {
  if (!estEnveloppeChiffree(valeur)) throw new ErreurValidation('Ce fichier n’est pas une sauvegarde chiffrée Compta-Transfert.');
  const version = (valeur as { version?: unknown }).version;
  if (version !== VERSION_CHIFFREMENT) {
    throw new ErreurValidation(
      `Sauvegarde chiffrée en version ${String(version)} non prise en charge par cette version de l’application : mettez-la à jour.`,
    );
  }
  const resultat = schemaEnveloppe.safeParse(valeur);
  if (!resultat.success) throw new ErreurValidation('En-tête de sauvegarde chiffrée invalide ou altéré.');
  return resultat.data;
}

function entete(e: Pick<EnveloppeChiffree, 'format' | 'version' | 'kdf' | 'iterations' | 'algorithme' | 'contenu'>): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify([e.format, e.version, e.kdf, e.iterations, e.algorithme, e.contenu]));
}

async function deriverCle(motDePasse: string, sel: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(motDePasse), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: sel, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Chiffre des octets avec un mot de passe. */
export async function chiffrer(
  donnees: Uint8Array<ArrayBuffer>,
  motDePasse: string,
  contenu: ContenuChiffre,
  options: { iterations?: number } = {},
): Promise<EnveloppeChiffree> {
  if (motDePasse.length === 0) throw new ErreurValidation([{ chemin: 'motDePasse', message: 'Le mot de passe est obligatoire.' }]);
  const enTete = {
    format: FORMAT_CHIFFRE,
    version: VERSION_CHIFFREMENT,
    kdf: 'PBKDF2-SHA-256',
    iterations: options.iterations ?? ITERATIONS_CHIFFREMENT,
    algorithme: 'AES-GCM-256',
    contenu,
  } as const;
  const sel = octetsAleatoires(TAILLE_SEL);
  const iv = octetsAleatoires(TAILLE_IV);
  const cle = await deriverCle(motDePasse, sel, enTete.iterations);
  const chiffre = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: entete(enTete) }, cle, donnees);
  return { ...enTete, sel: versBase64(sel), iv: versBase64(iv), donnees: versBase64(new Uint8Array(chiffre)) };
}

/** Déchiffre une enveloppe. Lève `ErreurDechiffrement` si le mot de passe est faux ou le fichier altéré. */
export async function dechiffrer(enveloppe: EnveloppeChiffree, motDePasse: string): Promise<Uint8Array<ArrayBuffer>> {
  const e = lireEnveloppe(enveloppe);
  let sel: Uint8Array<ArrayBuffer>;
  let iv: Uint8Array<ArrayBuffer>;
  let donnees: Uint8Array<ArrayBuffer>;
  try {
    sel = depuisBase64(e.sel);
    iv = depuisBase64(e.iv);
    donnees = depuisBase64(e.donnees);
  } catch {
    throw new ErreurDechiffrement('Fichier de sauvegarde chiffrée altéré (encodage invalide).');
  }
  if (sel.length !== TAILLE_SEL || iv.length !== TAILLE_IV) throw new ErreurDechiffrement('Fichier de sauvegarde chiffrée altéré.');
  const cle = await deriverCle(motDePasse, sel, e.iterations);
  try {
    const clair = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: entete(e) }, cle, donnees);
    return new Uint8Array(clair);
  } catch {
    throw new ErreurDechiffrement();
  }
}
