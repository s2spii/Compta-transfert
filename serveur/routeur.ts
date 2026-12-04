// Routeur : table (méthode, motif de chemin) → gestionnaire. La tâche suivante y ajoute la synchro.
import type { Base } from './base';
import * as compte from './compte';
import { ErreurHttp, cookieSession, reponseErreur, verifierAntiCsrf } from './http';
import { sessionsRenouvelees } from './sessions';
import * as synchro from './synchro';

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
  { methode: 'GET', motif: /^\/api\/synchro$/, gestionnaire: synchro.pull },
  { methode: 'POST', motif: /^\/api\/synchro$/, gestionnaire: synchro.push },
  { methode: 'POST', motif: /^\/api\/synchro\/restauration$/, gestionnaire: synchro.restaurer },
  { methode: 'GET', motif: /^\/api\/synchro\/espace$/, gestionnaire: synchro.espace },
  { methode: 'PUT', motif: /^\/api\/pieces\/([^/]+)\/([^/]+)$/, gestionnaire: synchro.deposerMorceau },
  { methode: 'GET', motif: /^\/api\/pieces\/([^/]+)\/([^/]+)$/, gestionnaire: synchro.lireMorceau },
];

/** Point d'entrée unique : anti-CSRF, routage, et toute erreur inattendue devient un 500 sans détail. */
export async function traiterRequete(req: Request, env: Environnement): Promise<Response> {
  try {
    verifierAntiCsrf(req);
    const chemin = new URL(req.url).pathname.replace(/\/+$/, '');
    for (const route of ROUTES) {
      const m = route.motif.exec(chemin);
      if (m && route.methode === req.method) {
        const rep = await route.gestionnaire(req, env, m.slice(1));
        // Session glissante : si elle a été prolongée, le cookie est ré-émis (sauf si la route le pose déjà).
        const jeton = sessionsRenouvelees.get(req);
        if (jeton && !rep.headers.has('Set-Cookie')) rep.headers.set('Set-Cookie', cookieSession(jeton));
        return rep;
      }
    }
    throw new ErreurHttp(404, 'introuvable', 'Route introuvable.');
  } catch (e) {
    return reponseErreur(e);
  }
}
