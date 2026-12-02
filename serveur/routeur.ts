// Routeur : table (méthode, motif de chemin) → gestionnaire. La tâche suivante y ajoute la synchro.
import type { Base } from './base';
import * as compte from './compte';
import { ErreurHttp, reponseErreur, verifierAntiCsrf } from './http';

export { DUREE_SESSION_MS, exigerSession } from './sessions';
export { effacerTentatives, noterEchec, verifierTemporisation } from './temporisation';

export interface Environnement {
  base: Base;
  codeInscription: string | undefined;
  maintenant: () => Date;
}

export type Gestionnaire = (req: Request, env: Environnement, parametres: string[]) => Promise<Response> | Response;

interface Route {
  methode: string;
  motif: RegExp;
  gestionnaire: Gestionnaire;
}

const ROUTES: Route[] = [
  { methode: 'GET', motif: /^\/api\/sante$/, gestionnaire: () => compte.sante() },
  { methode: 'GET', motif: /^\/api\/compte$/, gestionnaire: (_r, env) => compte.etatCompte(env) },
  { methode: 'POST', motif: /^\/api\/compte$/, gestionnaire: compte.creerCompte },
  { methode: 'POST', motif: /^\/api\/session$/, gestionnaire: compte.ouvrirSession },
  { methode: 'DELETE', motif: /^\/api\/session$/, gestionnaire: compte.fermerSession },
  { methode: 'GET', motif: /^\/api\/appareils$/, gestionnaire: compte.listerAppareils },
  { methode: 'DELETE', motif: /^\/api\/appareils\/([^/]+)$/, gestionnaire: (r, env, p) => compte.revoquerAppareil(r, env, p[0] ?? '') },
  { methode: 'POST', motif: /^\/api\/compte\/mot-de-passe$/, gestionnaire: compte.changerMotDePasse },
  { methode: 'POST', motif: /^\/api\/compte\/secours$/, gestionnaire: compte.reinitialiserParSecours },
  { methode: 'POST', motif: /^\/api\/compte\/remise-a-zero$/, gestionnaire: compte.remettreAZero },
];

/** Point d'entrée unique : anti-CSRF, routage, et toute erreur inattendue devient un 500 sans détail. */
export async function traiterRequete(req: Request, env: Environnement): Promise<Response> {
  try {
    verifierAntiCsrf(req);
    const chemin = new URL(req.url).pathname.replace(/\/+$/, '');
    for (const route of ROUTES) {
      const m = route.motif.exec(chemin);
      if (m && route.methode === req.method) return await route.gestionnaire(req, env, m.slice(1));
    }
    throw new ErreurHttp(404, 'introuvable', 'Route introuvable.');
  } catch (e) {
    return reponseErreur(e);
  }
}
