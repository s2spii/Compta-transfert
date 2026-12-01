/**
 * Code PIN de verrouillage (D-12) : format, hachage PBKDF2-SHA-256, vérification en temps
 * constant et temporisation progressive après échecs.
 *
 * Le PIN n'est JAMAIS conservé en clair : seuls le hachage, le sel et le nombre d'itérations
 * sont enregistrés (`Parametres.verrouillage.pin`). Ce module est pur (aucun accès à la base) ;
 * la persistance des essais est dans `verrouillage.ts`.
 */
import type { ParametresVerrouillage, PinVerrouillage } from '@/domaine/types';
import { depuisBase64, octetsAleatoires, versBase64 } from './base64';

/** Recommandation OWASP 2023 pour PBKDF2-HMAC-SHA-256. */
export const ITERATIONS_PIN = 310_000;
export const LONGUEUR_MIN_PIN = 4;
export const LONGUEUR_MAX_PIN = 8;
export const TAILLE_SEL_OCTETS = 16;
const TAILLE_HACHAGE_BITS = 256;

/** Nombre d'échecs tolérés avant la première temporisation. */
export const ESSAIS_AVANT_TEMPORISATION = 5;
const PREMIERE_TEMPORISATION_MS = 30_000;
const TEMPORISATION_MAX_MS = 15 * 60_000;

const FORMAT_PIN = /^[0-9]+$/;

/** Message d'erreur du format du PIN, ou `null` s'il est valide (4 à 8 chiffres 0-9). */
export function messageFormatPin(pin: string): string | null {
  if (pin.length < LONGUEUR_MIN_PIN || pin.length > LONGUEUR_MAX_PIN) {
    return `Le code doit comporter de ${LONGUEUR_MIN_PIN} à ${LONGUEUR_MAX_PIN} chiffres.`;
  }
  if (!FORMAT_PIN.test(pin)) return `Le code ne doit contenir que des chiffres (${LONGUEUR_MIN_PIN} à ${LONGUEUR_MAX_PIN} chiffres).`;
  return null;
}

async function deriver(pin: string, sel: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const cle = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sel, iterations }, cle, TAILLE_HACHAGE_BITS);
  return new Uint8Array(bits);
}

export interface OptionsHachage {
  /** Réservé aux tests (le défaut est `ITERATIONS_PIN`). */
  iterations?: number;
}

/** Hache un PIN valide avec un sel aléatoire. Lève une `Error` si le format est invalide. */
export async function hacherPin(pin: string, options: OptionsHachage = {}): Promise<PinVerrouillage> {
  const probleme = messageFormatPin(pin);
  if (probleme) throw new Error(probleme);
  const iterations = options.iterations ?? ITERATIONS_PIN;
  const sel = octetsAleatoires(TAILLE_SEL_OCTETS);
  const hachage = await deriver(pin, sel, iterations);
  return { hachage: versBase64(hachage), sel: versBase64(sel), iterations };
}

/** Compare deux suites d'octets sans s'arrêter à la première différence. */
export function egaliteTempsConstant(a: Uint8Array, b: Uint8Array): boolean {
  let difference = a.length ^ b.length;
  const longueur = Math.max(a.length, b.length);
  for (let i = 0; i < longueur; i += 1) difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return difference === 0;
}

/**
 * Vérifie un PIN contre le hachage stocké (avec ses propres sel et itérations).
 * Ne lève jamais : un hachage corrompu ou un format invalide donne `false`.
 */
export async function verifierPin(pin: string, stocke: PinVerrouillage): Promise<boolean> {
  if (messageFormatPin(pin) !== null) return false;
  try {
    const attendu = depuisBase64(stocke.hachage);
    const calcule = await deriver(pin, depuisBase64(stocke.sel), stocke.iterations);
    return egaliteTempsConstant(calcule, attendu);
  } catch {
    return false;
  }
}

/** Durée de temporisation après `tentativesEchouees` échecs consécutifs (30 s, 1 min, 2 min… 15 min). */
export function dureeTemporisationMs(tentativesEchouees: number): number {
  if (tentativesEchouees < ESSAIS_AVANT_TEMPORISATION) return 0;
  const palier = tentativesEchouees - ESSAIS_AVANT_TEMPORISATION;
  return Math.min(TEMPORISATION_MAX_MS, PREMIERE_TEMPORISATION_MS * 2 ** Math.min(palier, 20));
}

export interface EtatTemporisation {
  bloque: boolean;
  restantMs: number;
}

/** Temporisation en cours (d'après `bloqueJusquA`) à l'instant `maintenant`. */
export function etatTemporisation(verrouillage: Pick<ParametresVerrouillage, 'bloqueJusquA'>, maintenant: Date = new Date()): EtatTemporisation {
  if (!verrouillage.bloqueJusquA) return { bloque: false, restantMs: 0 };
  const restantMs = Date.parse(verrouillage.bloqueJusquA) - maintenant.getTime();
  return restantMs > 0 ? { bloque: true, restantMs } : { bloque: false, restantMs: 0 };
}
