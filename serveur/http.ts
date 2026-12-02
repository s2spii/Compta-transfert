// Utilitaires HTTP : réponses JSON, erreurs, corps borné, cookie de session, anti-CSRF.
import type { z } from 'zod';
import { ENTETE_CSRF, TAILLE_MAX_LOT, type CodeErreurApi } from '../src/domaine/synchro';

const NOM_COOKIE = 'ct_session';
const DUREE_SESSION_S = 90 * 24 * 60 * 60;

export class ErreurHttp extends Error {
  statut: number;
  code: CodeErreurApi;
  reessayerDansMs?: number;

  constructor(statut: number, code: CodeErreurApi, message: string, reessayerDansMs?: number) {
    super(message);
    this.name = 'ErreurHttp';
    this.statut = statut;
    this.code = code;
    if (reessayerDansMs !== undefined) this.reessayerDansMs = reessayerDansMs;
  }
}

export function reponseJson(corps: unknown, statut = 200, entetes?: HeadersInit): Response {
  const h = new Headers(entetes);
  h.set('Content-Type', 'application/json; charset=utf-8');
  h.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify(corps), { status: statut, headers: h });
}

export function reponseErreur(e: unknown): Response {
  if (e instanceof ErreurHttp) {
    return reponseJson(
      { code: e.code, message: e.message, ...(e.reessayerDansMs !== undefined ? { reessayerDansMs: e.reessayerDansMs } : {}) },
      e.statut,
    );
  }
  console.error('Erreur interne', e instanceof Error ? e.name : typeof e);
  return reponseJson({ code: 'interne', message: 'Erreur interne du serveur.' }, 500);
}

/** Lit les octets du corps en comptant au fil de l'eau : 413 dès que `tailleMax` est dépassé. */
export async function lireOctets(req: Request, tailleMax: number = TAILLE_MAX_LOT): Promise<Uint8Array<ArrayBuffer>> {
  const trop = () => new ErreurHttp(413, 'trop_volumineux', 'Requête trop volumineuse.');
  const annonce = Number(req.headers.get('Content-Length'));
  if (Number.isFinite(annonce) && annonce > tailleMax) throw trop();
  if (!req.body) return new Uint8Array(0);
  const lecteur = req.body.getReader();
  const morceaux: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    total += value.byteLength;
    if (total > tailleMax) {
      await lecteur.cancel().catch(() => undefined);
      throw trop();
    }
    morceaux.push(value);
  }
  const octets = new Uint8Array(total);
  let decalage = 0;
  for (const m of morceaux) {
    octets.set(m, decalage);
    decalage += m.byteLength;
  }
  return octets;
}

/** Lit un corps JSON borné (413 si trop gros, 400 si invalide). */
export async function lireCorps<S extends z.ZodType>(req: Request, schema: S, tailleMax: number = TAILLE_MAX_LOT): Promise<z.output<S>> {
  const octets = await lireOctets(req, tailleMax);
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(octets));
  } catch {
    throw new ErreurHttp(400, 'requete_invalide', 'Corps JSON invalide.');
  }
  const res = schema.safeParse(json);
  if (!res.success) throw new ErreurHttp(400, 'requete_invalide', 'Requête invalide.');
  return res.data;
}

export function lireCookie(req: Request, nom: string): string | null {
  const brut = req.headers.get('Cookie');
  if (!brut) return null;
  for (const morceau of brut.split(';')) {
    const i = morceau.indexOf('=');
    if (i < 0) continue;
    if (morceau.slice(0, i).trim() === nom) return morceau.slice(i + 1).trim();
  }
  return null;
}

/** Cookie de session (90 jours) ; `null` l'efface. */
export function cookieSession(jeton: string | null): string {
  const age = jeton === null ? 0 : DUREE_SESSION_S;
  return `${NOM_COOKIE}=${jeton ?? ''}; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
}

/** Toute méthode hors GET/HEAD exige l'en-tête personnalisé et une `Origin` identique. */
export function verifierAntiCsrf(req: Request): void {
  if (req.method === 'GET' || req.method === 'HEAD') return;
  const origine = req.headers.get('Origin');
  if (req.headers.get(ENTETE_CSRF) !== '1' || origine === null || origine !== new URL(req.url).origin) {
    throw new ErreurHttp(403, 'csrf', 'Requête refusée.');
  }
}
