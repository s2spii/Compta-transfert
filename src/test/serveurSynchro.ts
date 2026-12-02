// Serveur de synchro en mémoire (PGlite + routeur réel) : aucun réseau, un pot à cookies par client.
import { creerClientApi, type ClientApi } from '@/donnees/synchro/client';
import type { Base } from '../../serveur/base';
import { traiterRequete, type Environnement } from '../../serveur/routeur';
import { creerBasePglite } from '../../serveur/test/basePglite';

const ORIGINE = 'https://test.local';

export interface ServeurDeTest {
  base: Base;
  codeInscription: string;
  nouveauClient(): ClientApi;
  couperReseau(client: ClientApi, coupe: boolean): void;
  fermer(): Promise<void>;
}

export async function creerServeurDeTest(): Promise<ServeurDeTest> {
  const base = await creerBasePglite();
  const codeInscription = 'code-inscription-test';
  const env: Environnement = { base, codeInscription, maintenant: () => new Date() };
  const coupes = new WeakSet<ClientApi>();
  return {
    base,
    codeInscription,
    nouveauClient() {
      const cookies = new Map<string, string>();
      const fetchTest: typeof fetch = async (entree, init) => {
        if (coupes.has(client)) throw new TypeError('Failed to fetch');
        const url = new URL(typeof entree === 'string' ? entree : entree instanceof URL ? entree.href : entree.url, ORIGINE);
        const entetes = new Headers(init?.headers);
        entetes.set('Origin', ORIGINE);
        if (cookies.size > 0) entetes.set('Cookie', [...cookies].map(([n, v]) => `${n}=${v}`).join('; '));
        const rep = await traiterRequete(new Request(url, { ...init, headers: entetes }), env);
        for (const brut of rep.headers.getSetCookie()) {
          const [paire = '', ...attributs] = brut.split(';');
          const egal = paire.indexOf('=');
          if (egal < 0) continue;
          const nom = paire.slice(0, egal).trim();
          const valeur = paire.slice(egal + 1).trim();
          const efface = attributs.some((a) => /^\s*max-age\s*=\s*0\s*$/i.test(a)) || valeur === '';
          if (efface) cookies.delete(nom);
          else cookies.set(nom, valeur);
        }
        return rep;
      };
      const client: ClientApi = creerClientApi({ fetch: fetchTest });
      return client;
    },
    couperReseau(client, coupe) {
      if (coupe) coupes.add(client);
      else coupes.delete(client);
    },
    fermer: () => base.fermer(),
  };
}
