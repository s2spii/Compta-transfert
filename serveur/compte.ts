// Gestionnaires du compte unique, des sessions et des appareils.
import {
  normaliserCodeSecours,
  schemaChangementMotDePasse,
  schemaConnexion,
  schemaCreationCompte,
  schemaRemiseAZero,
  schemaSecours,
  type Appareil,
  type EtatCompte,
  type ReponseConnexion,
} from '../src/domaine/synchro';
import type { Requeteur } from './base';
import { egalTempsConstant, hacherSecret, verifierSecret } from './crypto';
import { ErreurHttp, cookieSession, lireCorps, reponseJson } from './http';
import type { Environnement } from './routeur';
import { creerSession, exigerSession } from './sessions';
import { effacerTentatives, noterEchec, verifierTemporisation, type CleTemporisation } from './temporisation';

interface LigneCompte extends Record<string, unknown> {
  sel: string;
  iterations: number;
  hachage_connexion: string;
  cle_donnees_emballee: string;
  hachage_secours: string;
  generation: number;
  cree_le: Date | string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Hachage factice : une connexion sans compte coûte le même temps qu'une connexion avec compte.
const HACHAGE_FACTICE = 'pbkdf2-sha256$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

async function lireCompte(tx: Requeteur): Promise<LigneCompte | undefined> {
  const [c] = await tx.requete<LigneCompte>(
    'SELECT sel, iterations, hachage_connexion, cle_donnees_emballee, hachage_secours, generation, cree_le FROM compte WHERE id = 1',
  );
  return c;
}

/** Les échecs sont écrits puis l'erreur levée après la validation de la transaction (sinon l'annulation les perdrait). */
async function transactionAvecEchecs(env: Environnement, fn: (tx: Requeteur) => Promise<Response | ErreurHttp>): Promise<Response> {
  const issue = await env.base.transaction(fn);
  if (issue instanceof ErreurHttp) throw issue;
  return issue;
}

function reponseSession(compte: LigneCompte, appareilId: string, jeton: string, statut = 200): Response {
  const corps: ReponseConnexion = { cleDonneesEmballee: compte.cle_donnees_emballee, generation: compte.generation, appareilId };
  return reponseJson(corps, statut, { 'Set-Cookie': cookieSession(jeton) });
}

export function sante(): Response {
  return reponseJson({ ok: true });
}

export async function etatCompte(env: Environnement): Promise<Response> {
  return env.base.transaction(async (tx) => {
    const c = await lireCompte(tx);
    const etat: EtatCompte = c ? { existe: true, sel: c.sel, iterations: c.iterations, generation: c.generation, creeLe: new Date(c.cree_le).toISOString() } : { existe: false };
    return reponseJson(etat);
  });
}

export async function creerCompte(req: Request, env: Environnement): Promise<Response> {
  const corps = await lireCorps(req, schemaCreationCompte);
  if (env.codeInscription === undefined || !egalTempsConstant(corps.codeInscription, env.codeInscription)) {
    throw new ErreurHttp(403, 'code_invalide', 'Code d’inscription invalide.');
  }
  const hachageConnexion = await hacherSecret(corps.cleConnexion);
  const hachageSecours = await hacherSecret(normaliserCodeSecours(corps.codeSecours));
  const maintenant = env.maintenant();
  return env.base.transaction(async (tx) => {
    const inseres = await tx.requete(
      `INSERT INTO compte (id, sel, iterations, hachage_connexion, cle_donnees_emballee, hachage_secours, cree_le)
       VALUES (1, $1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING RETURNING id`,
      [corps.sel, corps.iterations, hachageConnexion, corps.cleDonneesEmballee, hachageSecours, maintenant.toISOString()],
    );
    if (inseres.length === 0) throw new ErreurHttp(409, 'compte_existant', 'Un compte existe déjà.');
    const compte = await lireCompte(tx);
    if (!compte) throw new Error('compte introuvable après création');
    const { id, jeton } = await creerSession(tx, corps.nomAppareil, maintenant);
    return reponseSession(compte, id, jeton, 201);
  });
}

export async function ouvrirSession(req: Request, env: Environnement): Promise<Response> {
  const corps = await lireCorps(req, schemaConnexion);
  const maintenant = env.maintenant();
  return transactionAvecEchecs(env, async (tx) => {
    await verifierTemporisation(tx, 'connexion', maintenant);
    const compte = await lireCompte(tx);
    // Sans compte, l'échec est compté aussi : la réponse ne révèle rien de plus que GET /api/compte.
    const valide = await verifierSecret(corps.cleConnexion, compte?.hachage_connexion ?? HACHAGE_FACTICE);
    if (!compte || !valide) {
      await noterEchec(tx, 'connexion', maintenant);
      return new ErreurHttp(401, 'identifiants_invalides', 'Identifiants invalides.');
    }
    await effacerTentatives(tx, 'connexion');
    const { id, jeton } = await creerSession(tx, corps.nomAppareil, maintenant);
    return reponseSession(compte, id, jeton);
  });
}

export async function fermerSession(req: Request, env: Environnement): Promise<Response> {
  return env.base.transaction(async (tx) => {
    const session = await exigerSession(tx, req, env.maintenant());
    await tx.requete('DELETE FROM sessions WHERE id = $1', [session.id]);
    return reponseJson({ ok: true }, 200, { 'Set-Cookie': cookieSession(null) });
  });
}

export async function listerAppareils(req: Request, env: Environnement): Promise<Response> {
  return env.base.transaction(async (tx) => {
    const session = await exigerSession(tx, req, env.maintenant());
    const lignes = await tx.requete<{ id: string; nom_appareil: string; cree_le: Date | string; vu_le: Date | string }>(
      'SELECT id, nom_appareil, cree_le, vu_le FROM sessions WHERE expire_le > $1 ORDER BY cree_le, id',
      [env.maintenant().toISOString()],
    );
    const appareils: Appareil[] = lignes.map((l) => ({
      id: l.id,
      nom: l.nom_appareil,
      creeLe: new Date(l.cree_le).toISOString(),
      vuLe: new Date(l.vu_le).toISOString(),
      courant: l.id === session.id,
    }));
    return reponseJson(appareils);
  });
}

export async function revoquerAppareil(req: Request, env: Environnement, id: string): Promise<Response> {
  return env.base.transaction(async (tx) => {
    const session = await exigerSession(tx, req, env.maintenant());
    if (!UUID.test(id)) throw new ErreurHttp(404, 'introuvable', 'Appareil introuvable.');
    const supprimes = await tx.requete('DELETE FROM sessions WHERE id = $1 RETURNING id', [id]);
    if (supprimes.length === 0) throw new ErreurHttp(404, 'introuvable', 'Appareil introuvable.');
    return reponseJson({ ok: true }, 200, id === session.id ? { 'Set-Cookie': cookieSession(null) } : undefined);
  });
}

export async function changerMotDePasse(req: Request, env: Environnement): Promise<Response> {
  const corps = await lireCorps(req, schemaChangementMotDePasse);
  const maintenant = env.maintenant();
  return transactionAvecEchecs(env, async (tx) => {
    await exigerSession(tx, req, maintenant);
    await verifierTemporisation(tx, 'connexion', maintenant);
    const compte = await lireCompte(tx);
    if (!compte) return new ErreurHttp(401, 'identifiants_invalides', 'Identifiants invalides.');
    if (!(await verifierSecret(corps.ancienneCleConnexion, compte.hachage_connexion))) {
      await noterEchec(tx, 'connexion', maintenant);
      return new ErreurHttp(401, 'identifiants_invalides', 'Identifiants invalides.');
    }
    await effacerTentatives(tx, 'connexion');
    await tx.requete('UPDATE compte SET sel = $1, iterations = $2, hachage_connexion = $3, cle_donnees_emballee = $4 WHERE id = 1', [
      corps.sel,
      corps.iterations,
      await hacherSecret(corps.cleConnexion),
      corps.cleDonneesEmballee,
    ]);
    return reponseJson({ ok: true });
  });
}

async function codeSecoursValide(tx: Requeteur, saisie: string, maintenant: Date, cle: CleTemporisation): Promise<LigneCompte | null> {
  await verifierTemporisation(tx, cle, maintenant);
  const compte = await lireCompte(tx);
  const valide = await verifierSecret(normaliserCodeSecours(saisie), compte?.hachage_secours ?? HACHAGE_FACTICE);
  if (!compte || !valide) {
    await noterEchec(tx, cle, maintenant);
    return null;
  }
  await effacerTentatives(tx, cle);
  return compte;
}

const codeSecoursInvalide = () => new ErreurHttp(401, 'code_invalide', 'Code de secours invalide.');

export async function reinitialiserParSecours(req: Request, env: Environnement): Promise<Response> {
  const corps = await lireCorps(req, schemaSecours);
  const maintenant = env.maintenant();
  return transactionAvecEchecs(env, async (tx) => {
    const ancien = await codeSecoursValide(tx, corps.codeSecours, maintenant, 'secours');
    if (!ancien) return codeSecoursInvalide();
    await tx.requete('UPDATE compte SET sel = $1, iterations = $2, hachage_connexion = $3, cle_donnees_emballee = $4 WHERE id = 1', [
      corps.sel,
      corps.iterations,
      await hacherSecret(corps.cleConnexion),
      corps.cleDonneesEmballee,
    ]);
    await tx.requete('DELETE FROM sessions');
    // Nouveau mot de passe : les échecs de connexion comptés contre l'ancien ne doivent pas temporiser le nouveau.
    await effacerTentatives(tx, 'connexion');
    const { id, jeton } = await creerSession(tx, corps.nomAppareil, maintenant);
    return reponseSession({ ...ancien, cle_donnees_emballee: corps.cleDonneesEmballee }, id, jeton);
  });
}

export async function remettreAZero(req: Request, env: Environnement): Promise<Response> {
  const corps = await lireCorps(req, schemaRemiseAZero);
  const maintenant = env.maintenant();
  return transactionAvecEchecs(env, async (tx) => {
    const compte = await codeSecoursValide(tx, corps.codeSecours, maintenant, 'secours');
    if (!compte) return codeSecoursInvalide();
    // Même verrou que le push : aucune écriture en vol ne survit à la remise à zéro.
    await tx.requete('SELECT pg_advisory_xact_lock(7243002)');
    for (const table of ['compte', 'sessions', 'enregistrements', 'morceaux_pieces', 'tentatives']) {
      await tx.requete(`DELETE FROM ${table}`);
    }
    return reponseJson({ ok: true }, 200, { 'Set-Cookie': cookieSession(null) });
  });
}
