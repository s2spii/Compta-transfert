// Aide de test : appelle le routeur comme le ferait Netlify, avec Origin et en-tête CSRF.
import { ENTETE_CSRF } from '../../src/domaine/synchro';
import { traiterRequete, type Environnement } from '../routeur';

export const ORIGINE_TEST = 'https://app.test';

export interface ResultatAppel {
  statut: number;
  corps: unknown;
  /** Paire `nom=valeur` du `Set-Cookie` (valeur vide si effacé), `null` si absent. */
  cookie: string | null;
}

export async function appeler(
  env: Environnement,
  methode: string,
  chemin: string,
  corps?: unknown,
  cookie?: string | null,
  options: { sansCsrf?: boolean } = {},
): Promise<ResultatAppel> {
  const entetes: Record<string, string> = {};
  if (!options.sansCsrf) {
    entetes.Origin = ORIGINE_TEST;
    entetes[ENTETE_CSRF] = '1';
  }
  if (cookie) entetes.Cookie = cookie;
  const init: RequestInit = { method: methode, headers: entetes };
  if (corps !== undefined) {
    entetes['Content-Type'] = 'application/json';
    init.body = JSON.stringify(corps);
  }
  const rep = await traiterRequete(new Request(`${ORIGINE_TEST}${chemin}`, init), env);
  const texte = await rep.text();
  const brut = rep.headers.get('Set-Cookie');
  return {
    statut: rep.status,
    corps: texte ? (JSON.parse(texte) as unknown) : null,
    cookie: brut ? (brut.split(';')[0] ?? null) : null,
  };
}
