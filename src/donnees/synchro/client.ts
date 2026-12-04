/**
 * Client HTTP typé de l'API de synchronisation (`/api/*`, même origine).
 * Les réponses sont validées par Zod ; aucun secret n'est journalisé.
 */
import { z } from 'zod';
import {
  ENTETE_CSRF,
  schemaAppareil,
  schemaEtatCompte,
  schemaErreurApi,
  schemaReponseConnexion,
  schemaReponsePull,
  schemaReponsePush,
  type Appareil,
  type ChangementMotDePasse,
  type CodeErreurApi,
  type Connexion,
  type CreationCompte,
  type EtatCompte,
  type RemiseAZero,
  type ReponseConnexion,
  type ReponsePull,
  type ReponsePush,
  type RequetePush,
  type Secours,
} from '@/domaine/synchro';
import { ErreurMetier } from '../erreurs';

export type {
  Appareil,
  ChangementMotDePasse,
  Connexion,
  CreationCompte,
  EtatCompte,
  RemiseAZero,
  ReponseConnexion,
  ReponsePull,
  ReponsePush,
  RequetePush,
  Secours,
};

/** Réponse HTTP d'erreur du serveur (ou réponse invalide : statut 500, code `interne`). */
export class ErreurApi extends ErreurMetier {
  readonly statut: number;
  override readonly code: CodeErreurApi;
  readonly reessayerDansMs?: number;

  constructor(statut: number, code: CodeErreurApi, message: string, reessayerDansMs?: number) {
    super(code, message);
    this.name = 'ErreurApi';
    this.statut = statut;
    this.code = code;
    if (reessayerDansMs !== undefined) this.reessayerDansMs = reessayerDansMs;
  }
}

/** Échec de `fetch` : l'appareil est hors ligne ou le serveur est injoignable. */
export class ErreurReseau extends ErreurMetier {
  constructor() {
    super('reseau', 'Serveur injoignable : vérifiez votre connexion internet.');
    this.name = 'ErreurReseau';
  }
}

export interface ClientApi {
  etatCompte(): Promise<EtatCompte>;
  creerCompte(c: CreationCompte): Promise<ReponseConnexion>;
  connexion(c: Connexion): Promise<ReponseConnexion>;
  deconnexion(): Promise<void>;
  appareils(): Promise<Appareil[]>;
  revoquerAppareil(id: string): Promise<void>;
  changerMotDePasse(c: ChangementMotDePasse): Promise<void>;
  secours(c: Secours): Promise<ReponseConnexion>;
  remiseAZero(c: RemiseAZero): Promise<void>;
  pull(depuis: number, generation: number): Promise<ReponsePull>;
  push(r: RequetePush): Promise<ReponsePush>;
  restaurationCompte(generation: number, restaurationId: string): Promise<{ generation: number }>;
  espace(): Promise<{ octets: number; quotaOctets: number }>;
  envoyerMorceau(pieceId: string, indice: number, octets: Uint8Array, generation: number): Promise<void>;
  lireMorceau(pieceId: string, indice: number): Promise<Uint8Array>;
}

const schemaOk = z.object({ ok: z.literal(true) });
const schemaGeneration = z.object({ generation: z.int().min(1) });
const schemaEspace = z.object({ octets: z.int().min(0), quotaOctets: z.int().min(0) });

const reponseInvalide = () => new ErreurApi(500, 'interne', 'Réponse inattendue du serveur.');

/** Délai maximal d'une requête : au-delà, `ErreurReseau` (le cycle de synchro ne reste pas bloqué). */
export const DELAI_REQUETE_MS = 30_000;

export function creerClientApi(options: { base?: string; fetch?: typeof fetch; delaiMs?: number } = {}): ClientApi {
  const base = (options.base ?? '').replace(/\/+$/, '');
  const echeances = new WeakMap<Response, { delai: Promise<never>; fin: () => void }>();
  const appelerFetch: typeof fetch = (entree, init) => (options.fetch ?? globalThis.fetch)(entree, init);

  async function envoyer(methode: string, chemin: string, corps?: BodyInit, typeContenu?: string): Promise<Response> {
    const entetes: Record<string, string> = {};
    if (methode !== 'GET') entetes[ENTETE_CSRF] = '1';
    if (typeContenu) entetes['Content-Type'] = typeContenu;
    const init: RequestInit = { method: methode, headers: entetes, credentials: 'same-origin' };
    if (corps !== undefined) init.body = corps;
    const controleur = new AbortController();
    init.signal = controleur.signal;
    let minuterie: ReturnType<typeof setTimeout> | undefined;
    const delai = new Promise<never>((_, rejeter) => {
      minuterie = setTimeout(() => {
        controleur.abort();
        rejeter(new ErreurReseau());
      }, options.delaiMs ?? DELAI_REQUETE_MS);
    });
    delai.catch(() => undefined); // jamais de rejet non géré si personne n'attend plus
    const fin = () => clearTimeout(minuterie);
    let rep: Response;
    try {
      rep = await Promise.race([appelerFetch(`${base}${chemin}`, init), delai]);
    } catch {
      fin();
      throw new ErreurReseau();
    }
    // L'échéance court jusqu'à la fin de la lecture du corps (`lireCorps`).
    echeances.set(rep, { delai, fin });
    if (rep.ok) return rep;
    let erreur: ErreurApi;
    try {
      const analyse = schemaErreurApi.safeParse(await lireCorps(rep, () => rep.json()));
      erreur = analyse.success
        ? new ErreurApi(rep.status, analyse.data.code, analyse.data.message, analyse.data.reessayerDansMs)
        : new ErreurApi(rep.status, 'interne', 'Erreur du serveur.');
    } catch (e) {
      if (e instanceof ErreurReseau) throw e;
      erreur = new ErreurApi(rep.status, 'interne', 'Erreur du serveur.');
    }
    throw erreur;
  }

  /** Lit le corps sous l'échéance de la requête ; l'échéance est levée à la fin de la lecture. */
  async function lireCorps<T>(rep: Response, lire: () => Promise<T>): Promise<T> {
    const e = echeances.get(rep);
    if (!e) return lire();
    try {
      return await Promise.race([lire(), e.delai]);
    } finally {
      e.fin();
    }
  }

  async function json<S extends z.ZodType>(schema: S, rep: Response): Promise<z.output<S>> {
    let brut: unknown;
    try {
      brut = await lireCorps(rep, () => rep.json());
    } catch (e) {
      if (e instanceof ErreurReseau) throw e;
      throw reponseInvalide();
    }
    const res = schema.safeParse(brut);
    if (!res.success) throw reponseInvalide();
    return res.data;
  }

  const jsonBrut = (methode: string, chemin: string, corps?: unknown) =>
    envoyer(methode, chemin, corps === undefined ? undefined : JSON.stringify(corps), corps === undefined ? undefined : 'application/json');
  const confirmer = async (rep: Response): Promise<void> => {
    await json(schemaOk, rep);
  };
  const enc = encodeURIComponent;

  return {
    async etatCompte() {
      return json(schemaEtatCompte, await jsonBrut('GET', '/api/compte'));
    },
    async creerCompte(c) {
      return json(schemaReponseConnexion, await jsonBrut('POST', '/api/compte', c));
    },
    async connexion(c) {
      return json(schemaReponseConnexion, await jsonBrut('POST', '/api/session', c));
    },
    async deconnexion() {
      await confirmer(await jsonBrut('DELETE', '/api/session'));
    },
    async appareils() {
      return json(z.array(schemaAppareil), await jsonBrut('GET', '/api/appareils'));
    },
    async revoquerAppareil(id) {
      await confirmer(await jsonBrut('DELETE', `/api/appareils/${enc(id)}`));
    },
    async changerMotDePasse(c) {
      await confirmer(await jsonBrut('POST', '/api/compte/mot-de-passe', c));
    },
    async secours(c) {
      return json(schemaReponseConnexion, await jsonBrut('POST', '/api/compte/secours', c));
    },
    async remiseAZero(c) {
      await confirmer(await jsonBrut('POST', '/api/compte/remise-a-zero', c));
    },
    async pull(depuis, generation) {
      return json(schemaReponsePull, await jsonBrut('GET', `/api/synchro?depuis=${depuis}&generation=${generation}`));
    },
    async push(r) {
      return json(schemaReponsePush, await jsonBrut('POST', '/api/synchro', r));
    },
    async restaurationCompte(generation, restaurationId) {
      return json(schemaGeneration, await jsonBrut('POST', '/api/synchro/restauration', { generation, restaurationId }));
    },
    async espace() {
      return json(schemaEspace, await jsonBrut('GET', '/api/synchro/espace'));
    },
    async envoyerMorceau(pieceId, indice, octets, generation) {
      const corps = new Uint8Array(octets.byteLength);
      corps.set(octets);
      await confirmer(await envoyer('PUT', `/api/pieces/${enc(pieceId)}/${indice}?generation=${generation}`, corps, 'application/octet-stream'));
    },
    async lireMorceau(pieceId, indice) {
      const rep = await envoyer('GET', `/api/pieces/${enc(pieceId)}/${indice}`);
      return new Uint8Array(await lireCorps(rep, () => rep.arrayBuffer()));
    },
  };
}

let instance: ClientApi | null = null;

/** Instance par défaut, créée à la première utilisation (aucun appel réseau à l'import). */
export function clientApi(): ClientApi {
  instance ??= creerClientApi();
  return instance;
}

/** Remplace l'instance par défaut (tests) ; `null` la réinitialise. */
export function definirClientApi(c: ClientApi | null): void {
  instance = c;
}
