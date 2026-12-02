// Échange des paquets chiffrés : pull, push, restauration, espace, justificatifs. Le serveur n'interprète jamais `contenu`.
import { z } from 'zod';
import { LIMITE_PULL, QUOTA_OCTETS, TAILLE_MORCEAU_PIECE, schemaRequetePush, type EnregistrementServeur, type ResultatPush, type TableSynchro } from '../src/domaine/synchro';
import type { Requeteur } from './base';
import { ErreurHttp, lireCorps, lireOctets, reponseJson } from './http';
import type { Environnement } from './routeur';
import { exigerSession } from './sessions';

/** Verrou consultatif commun au push, à la restauration et au dépôt de morceaux. */
const VERROU_PUSH = 7243002;

interface LigneEnregistrement extends Record<string, unknown> {
  tbl: string;
  id: string;
  rev: number | string | bigint;
  supprime: boolean;
  contenu: string;
}

const versEnregistrement = (l: LigneEnregistrement): EnregistrementServeur => ({
  table: l.tbl as TableSynchro,
  id: l.id,
  rev: Number(l.rev),
  supprime: l.supprime,
  contenu: l.contenu,
});

const perimee = () => new ErreurHttp(409, 'generation_perimee', 'Cet appareil est sur une génération périmée du compte.');

async function lireGeneration(tx: Requeteur): Promise<number> {
  const [c] = await tx.requete<{ generation: number }>('SELECT generation FROM compte WHERE id = 1');
  if (!c) throw new ErreurHttp(404, 'compte_absent', 'Aucun compte.');
  return Number(c.generation);
}

function entierParam(valeur: string | null | undefined, nom: string, min: number): number {
  const n = valeur !== null && valeur !== undefined && /^\d{1,15}$/.test(valeur) ? Number(valeur) : NaN;
  if (!Number.isSafeInteger(n) || n < min) throw new ErreurHttp(400, 'requete_invalide', `Paramètre ${nom} invalide.`);
  return n;
}

function idPiece(brut: string | undefined): string {
  let id: string;
  try {
    id = decodeURIComponent(brut ?? '');
  } catch {
    throw new ErreurHttp(400, 'requete_invalide', 'Identifiant invalide.');
  }
  if (id.length < 1 || id.length > 200) throw new ErreurHttp(400, 'requete_invalide', 'Identifiant invalide.');
  return id;
}

export async function pull(req: Request, env: Environnement): Promise<Response> {
  const url = new URL(req.url);
  const depuis = entierParam(url.searchParams.get('depuis'), 'depuis', 0);
  const generation = entierParam(url.searchParams.get('generation'), 'generation', 1);
  return env.base.transaction(async (tx) => {
    await exigerSession(tx, req, env.maintenant());
    if ((await lireGeneration(tx)) !== generation) throw perimee();
    const lignes = await tx.requete<LigneEnregistrement>(
      'SELECT tbl, id, rev, supprime, contenu FROM enregistrements WHERE rev > $1 ORDER BY rev LIMIT $2',
      [depuis, LIMITE_PULL + 1],
    );
    const termine = lignes.length <= LIMITE_PULL;
    const enregistrements = lignes.slice(0, LIMITE_PULL).map(versEnregistrement);
    const curseur = enregistrements.at(-1)?.rev ?? depuis;
    return reponseJson({ generation, enregistrements, curseur, termine });
  });
}

export async function push(req: Request, env: Environnement): Promise<Response> {
  const corps = await lireCorps(req, schemaRequetePush);
  return env.base.transaction(async (tx) => {
    const session = await exigerSession(tx, req, env.maintenant());
    await tx.requete('SELECT pg_advisory_xact_lock($1)', [VERROU_PUSH]);
    if ((await lireGeneration(tx)) !== corps.generation) throw perimee();
    const resultats: ResultatPush[] = [];
    for (const c of corps.changements) {
      const estAudit = c.table === 'audit';
      const [existant] = await tx.requete<LigneEnregistrement>(
        `SELECT tbl, id, rev, supprime, contenu FROM enregistrements WHERE tbl = $1 AND id = $2${estAudit ? '' : ' FOR UPDATE'}`,
        [c.table, c.id],
      );
      if (estAudit && existant) {
        // Ajout seul : un doublon est toujours accepté, avec la rev existante.
        resultats.push({ statut: 'accepte', table: c.table, id: c.id, rev: Number(existant.rev) });
        continue;
      }
      if (!estAudit && existant && Number(existant.rev) !== c.revBase) {
        resultats.push({ statut: 'conflit', table: c.table, id: c.id, actuel: versEnregistrement(existant) });
        continue;
      }
      const [ligne] = await tx.requete<{ rev: number | string | bigint }>(
        `INSERT INTO enregistrements (tbl, id, rev, supprime, contenu, maj_le, session_id)
         VALUES ($1, $2, nextval('revisions'), $3, $4, $5, $6)
         ON CONFLICT (tbl, id) DO UPDATE SET rev = EXCLUDED.rev, supprime = EXCLUDED.supprime,
           contenu = EXCLUDED.contenu, maj_le = EXCLUDED.maj_le, session_id = EXCLUDED.session_id
         RETURNING rev`,
        [c.table, c.id, c.supprime, c.contenu, env.maintenant().toISOString(), session.id],
      );
      if (!ligne) throw new Error('enregistrement non écrit');
      if (c.table === 'piecesJointes' && c.supprime) {
        await tx.requete('DELETE FROM morceaux_pieces WHERE piece_id = $1', [c.id]);
      }
      resultats.push({ statut: 'accepte', table: c.table, id: c.id, rev: Number(ligne.rev) });
    }
    return reponseJson({ resultats });
  });
}

const schemaRestauration = z.object({ generation: z.int().min(1) });

export async function restaurer(req: Request, env: Environnement): Promise<Response> {
  const corps = await lireCorps(req, schemaRestauration);
  return env.base.transaction(async (tx) => {
    await exigerSession(tx, req, env.maintenant());
    await tx.requete('SELECT pg_advisory_xact_lock($1)', [VERROU_PUSH]);
    if ((await lireGeneration(tx)) !== corps.generation) throw perimee();
    await tx.requete('DELETE FROM enregistrements');
    await tx.requete('DELETE FROM morceaux_pieces');
    const [c] = await tx.requete<{ generation: number }>('UPDATE compte SET generation = generation + 1 WHERE id = 1 RETURNING generation');
    return reponseJson({ generation: Number(c?.generation) });
  });
}

export async function espace(req: Request, env: Environnement): Promise<Response> {
  return env.base.transaction(async (tx) => {
    await exigerSession(tx, req, env.maintenant());
    const [l] = await tx.requete<{ total: number | string | bigint }>(
      `SELECT (SELECT COALESCE(SUM(octet_length(contenu)), 0) FROM enregistrements)::bigint
            + (SELECT COALESCE(SUM(octet_length(contenu)), 0) FROM morceaux_pieces)::bigint AS total`,
    );
    return reponseJson({ octets: Number(l?.total ?? 0), quotaOctets: QUOTA_OCTETS });
  });
}

export async function deposerMorceau(req: Request, env: Environnement, p: string[]): Promise<Response> {
  const id = idPiece(p[0]);
  const indice = entierParam(p[1], 'indice', 0);
  const generation = entierParam(new URL(req.url).searchParams.get('generation'), 'generation', 1);
  const octets = await lireOctets(req, TAILLE_MORCEAU_PIECE + 64);
  return env.base.transaction(async (tx) => {
    await exigerSession(tx, req, env.maintenant());
    await tx.requete('SELECT pg_advisory_xact_lock($1)', [VERROU_PUSH]);
    if ((await lireGeneration(tx)) !== generation) throw perimee();
    await tx.requete(
      `INSERT INTO morceaux_pieces (piece_id, indice, contenu) VALUES ($1, $2, $3)
       ON CONFLICT (piece_id, indice) DO UPDATE SET contenu = EXCLUDED.contenu`,
      [id, indice, octets],
    );
    return reponseJson({ ok: true });
  });
}

export async function lireMorceau(req: Request, env: Environnement, p: string[]): Promise<Response> {
  const id = idPiece(p[0]);
  const indice = entierParam(p[1], 'indice', 0);
  return env.base.transaction(async (tx) => {
    await exigerSession(tx, req, env.maintenant());
    const [l] = await tx.requete<{ contenu: Uint8Array<ArrayBuffer> }>('SELECT contenu FROM morceaux_pieces WHERE piece_id = $1 AND indice = $2', [id, indice]);
    if (!l) throw new ErreurHttp(404, 'introuvable', 'Morceau introuvable.');
    return new Response(l.contenu, { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } });
  });
}
