// Fonction Netlify : toute l'API de synchronisation sous /api/*.
import type { Config, Context } from '@netlify/functions';
import { creerBaseNeon } from '../../serveur/base';
import { reponseErreur, reponseJson } from '../../serveur/http';
import { migrerUneFois } from '../../serveur/migrations';
import { traiterRequete } from '../../serveur/routeur';

export default async (req: Request, context: Context): Promise<Response> => {
  // La sonde de santé ne touche jamais la base.
  if (req.method === 'GET' && new URL(req.url).pathname.replace(/\/+$/, '') === '/api/sante') {
    return reponseJson({ ok: true });
  }
  const url = Netlify.env.get('DATABASE_URL');
  if (!url) {
    return reponseJson({ code: 'interne', message: 'Base de données non configurée.' }, 503);
  }
  const base = creerBaseNeon(url);
  try {
    await migrerUneFois(base);
    return await traiterRequete(req, {
      base,
      codeInscription: Netlify.env.get('SYNCHRO_CODE_INSCRIPTION'),
      maintenant: () => new Date(),
    });
  } catch (e) {
    return reponseErreur(e);
  } finally {
    context.waitUntil(base.fermer());
  }
};

export const config: Config = { path: '/api/*' };
