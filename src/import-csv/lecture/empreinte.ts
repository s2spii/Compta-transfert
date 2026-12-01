/**
 * Empreinte SHA-256 d'un fichier (WebCrypto) : détecte un fichier déjà importé
 * (`trouverLotsParEmpreinte`).
 */

/** SHA-256 hexadécimal (64 caractères minuscules). */
export async function empreinteSha256(donnees: Uint8Array | ArrayBuffer): Promise<string> {
  const octets = donnees instanceof Uint8Array ? donnees : new Uint8Array(donnees);
  const condense = await crypto.subtle.digest('SHA-256', octets as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(condense), (o) => o.toString(16).padStart(2, '0')).join('');
}
