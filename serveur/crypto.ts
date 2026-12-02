// Hachage des secrets et jetons : WebCrypto uniquement (pas de `node:`).
const ITERATIONS = 100_000;
const OCTETS_SEL = 16;
const BITS_HACHAGE = 256;
const encodeur = new TextEncoder();

function versBase64(octets: Uint8Array): string {
  let s = '';
  for (const o of octets) s += String.fromCharCode(o);
  return btoa(s);
}

function depuisBase64(texte: string): Uint8Array {
  const s = atob(texte);
  const octets = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) octets[i] = s.charCodeAt(i);
  return octets;
}

function versBase64Url(octets: Uint8Array): string {
  return versBase64(octets).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function deriver(secret: string, sel: Uint8Array, iterations: number): Promise<Uint8Array> {
  const cle = await crypto.subtle.importKey('raw', encodeur.encode(secret), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sel as BufferSource, iterations }, cle, BITS_HACHAGE);
  return new Uint8Array(bits);
}

export function egalTempsConstant(a: string, b: string): boolean {
  const x = encodeur.encode(a);
  const y = encodeur.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** Format : `pbkdf2-sha256$100000$<sel b64>$<hash b64>`. */
export async function hacherSecret(secret: string): Promise<string> {
  const sel = crypto.getRandomValues(new Uint8Array(OCTETS_SEL));
  const hachage = await deriver(secret, sel, ITERATIONS);
  return `pbkdf2-sha256$${ITERATIONS}$${versBase64(sel)}$${versBase64(hachage)}`;
}

export async function verifierSecret(secret: string, hache: string): Promise<boolean> {
  const parties = hache.split('$');
  if (parties.length !== 4 || parties[0] !== 'pbkdf2-sha256') return false;
  const iterations = Number(parties[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 10_000_000) return false;
  try {
    const sel = depuisBase64(parties[2] ?? '');
    const calcule = await deriver(secret, sel, iterations);
    return egalTempsConstant(versBase64(calcule), parties[3] ?? '');
  } catch {
    return false;
  }
}

/** 32 octets aléatoires en base64url. */
export function jetonAleatoire(): string {
  return versBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/** SHA-256 hexadécimal : seul ce condensé du jeton est stocké. */
export async function hacherJeton(jeton: string): Promise<string> {
  const condense = new Uint8Array(await crypto.subtle.digest('SHA-256', encodeur.encode(jeton)));
  return Array.from(condense, (o) => o.toString(16).padStart(2, '0')).join('');
}
