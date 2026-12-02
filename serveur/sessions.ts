// Sessions : jeton aléatoire en cookie, seul son condensé est stocké ; 90 jours glissants.
import type { Requeteur } from './base';
import { hacherJeton, jetonAleatoire } from './crypto';
import { ErreurHttp, lireCookie } from './http';

export const DUREE_SESSION_MS = 90 * 24 * 3600 * 1000;
const UN_JOUR_MS = 24 * 3600 * 1000;
export const NOM_COOKIE_SESSION = 'ct_session';

/** Requêtes dont la session a été prolongée : le routeur ré-émet alors le cookie (Max-Age de 90 jours neufs). */
export const sessionsRenouvelees = new WeakMap<Request, string>();

/** Crée une session et renvoie son identifiant et le jeton (à poser en cookie). */
export async function creerSession(tx: Requeteur, nomAppareil: string, maintenant: Date): Promise<{ id: string; jeton: string }> {
  const jeton = jetonAleatoire();
  const [ligne] = await tx.requete<{ id: string }>(
    `INSERT INTO sessions (hachage_jeton, nom_appareil, cree_le, vu_le, expire_le)
     VALUES ($1, $2, $3, $3, $4) RETURNING id`,
    [await hacherJeton(jeton), nomAppareil, maintenant.toISOString(), new Date(maintenant.getTime() + DUREE_SESSION_MS).toISOString()],
  );
  if (!ligne) throw new Error('session non créée');
  return { id: ligne.id, jeton };
}

export async function exigerSession(tx: Requeteur, req: Request, maintenant: Date): Promise<{ id: string; nomAppareil: string; renouvelee: boolean }> {
  const jeton = lireCookie(req, NOM_COOKIE_SESSION);
  const refus = () => new ErreurHttp(401, 'non_connecte', 'Connexion requise.');
  if (!jeton) throw refus();
  const [ligne] = await tx.requete<{ id: string; nom_appareil: string; vu_le: Date | string }>(
    'SELECT id, nom_appareil, vu_le FROM sessions WHERE hachage_jeton = $1 AND expire_le > $2',
    [await hacherJeton(jeton), maintenant.toISOString()],
  );
  if (!ligne) throw refus();
  let renouvelee = false;
  if (maintenant.getTime() - new Date(ligne.vu_le).getTime() > UN_JOUR_MS) {
    renouvelee = true;
    sessionsRenouvelees.set(req, jeton);
    await tx.requete('UPDATE sessions SET vu_le = $2, expire_le = $3 WHERE id = $1', [
      ligne.id,
      maintenant.toISOString(),
      new Date(maintenant.getTime() + DUREE_SESSION_MS).toISOString(),
    ]);
  }
  return { id: ligne.id, nomAppareil: ligne.nom_appareil, renouvelee };
}
