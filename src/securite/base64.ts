/**
 * Encodage base64 d'octets (sel, IV, hachages, pièces jointes des sauvegardes).
 * Traitement par blocs : pas de dépassement de pile sur les gros fichiers.
 */

const TAILLE_BLOC = 0x8000;

export function versBase64(octets: Uint8Array): string {
  let binaire = '';
  for (let i = 0; i < octets.length; i += TAILLE_BLOC) {
    binaire += String.fromCharCode(...octets.subarray(i, i + TAILLE_BLOC));
  }
  return btoa(binaire);
}

/** Décode une chaîne base64. Lève une `Error` si la chaîne n'est pas du base64 valide. */
export function depuisBase64(texte: string): Uint8Array<ArrayBuffer> {
  const binaire = atob(texte);
  const octets = new Uint8Array(binaire.length);
  for (let i = 0; i < binaire.length; i += 1) octets[i] = binaire.charCodeAt(i);
  return octets;
}

/** Octets aléatoires cryptographiquement sûrs. */
export function octetsAleatoires(taille: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(taille));
}
