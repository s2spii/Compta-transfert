// Échange des paquets chiffrés : pull, push, restauration, espace, justificatifs. Le serveur n'interprète jamais `contenu`.
import { LIMITE_PULL, QUOTA_OCTETS, TAILLE_MORCEAU_PIECE, schemaRequeteRestauration, schemaRequetePush, type EnregistrementServeur, type ResultatPush, type TableSynchro } from '../src/domaine/synchro';
import type { Requeteur } from './base';
import { ErreurHttp, lireCorps, lireOctets, reponseJson } from './http';
import type { Environnement } from './routeur';
import { exigerSession } from './sessions';

/** Verrou consultatif commun au push, à la restauration et au dépôt de morceaux. */
const VERROU_PUSH = 7243002;

/**
 * Contenu chiffré au plus par page de réception : la réponse reste sous la limite d'environ 6 Mo
 * des fonctions Netlify (500 enregistrements de 512 Kio la dépasseraient). Une page contient
 * toujours au moins un enregistrement, sinon la réception resterait bloquée au même curseur.
 */
export const OCTETS_MAX_PAGE_PULL = 4 * 1024 * 1024;

interface LigneEnregistrement extends Record<string, unknown> {
  tbl: string;
  id: string;
  rev: number | string | bigint;
  supprime: boolean;
  contenu: string;
}

interface LignePull extends LigneEnregistrement {
  /** Dans le plafond d'octets de la page (le contenu des autres lignes n'est pas lu). */
  garde: boolean;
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
    // Cumul des tailles dans l'ordre des révisions (`octet_length` ne lit pas le contenu) : seules les
    // lignes dans le plafond, et toujours la première, renvoient leur contenu.
    const lignes = await tx.requete<LignePull>(
      `SELECT tbl, id, rev, supprime, CASE WHEN garde THEN contenu ELSE '' END AS contenu, garde FROM (
         SELECT tbl, id, rev, supprime, contenu,
                (row_number() OVER w = 1 OR sum(octet_length(contenu)) OVER w <= $3) AS garde
         FROM enregistrements WHERE rev > $1
         WINDOW w AS (ORDER BY rev ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
         ORDER BY rev LIMIT $2
       ) t ORDER BY rev`,
      [depuis, LIMITE_PULL + 1, OCTETS_MAX_PAGE_PULL],
    );
    const gardees = lignes.slice(0, LIMITE_PULL);
    const coupure = gardees.findIndex((l) => !l.garde);
    const page = coupure < 0 ? gardees : gardees.slice(0, coupure);
    const termine = coupure < 0 && lignes.length <= LIMITE_PULL;
    const enregistrements = page.map(versEnregistrement);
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
    const cles = new Set<string>();
    for (const c of corps.changements) {
      const cle = `${c.table}\u0000${c.id}`;
      if (cles.has(cle) || (c.table === 'audit' && c.supprime)) throw new ErreurHttp(400, 'requete_invalide', 'Lot invalide.');
      cles.add(cle);
    }
    const maj = env.maintenant().toISOString();
    // Une seule lecture (avec verrou de ligne) de l'état courant de tous les changements du lot.
    const existants = new Map<string, LigneEnregistrement>();
    if (corps.changements.length > 0) {
      const lignes = await tx.requete<LigneEnregistrement>(
        `SELECT tbl, id, rev, supprime, contenu FROM enregistrements
         WHERE (tbl, id) IN (SELECT * FROM unnest($1::text[], $2::text[])) FOR UPDATE`,
        [corps.changements.map((c) => c.table), corps.changements.map((c) => c.id)],
      );
      for (const l of lignes) existants.set(`${l.tbl}\u0000${l.id}`, l);
    }
    const resultats: (ResultatPush | null)[] = corps.changements.map(() => null);
    const acceptes: number[] = []; // indices des changements non audit à écrire
    const audits: number[] = []; // indices des audits absents du serveur
    corps.changements.forEach((c, i) => {
      const existant = existants.get(`${c.table}\u0000${c.id}`);
      if (c.table === 'audit') {
        // Ajout seul : un doublon reste « accepté » avec la rev existante, sans jamais être réécrit.
        if (existant) resultats[i] = { statut: 'accepte', table: c.table, id: c.id, rev: Number(existant.rev) };
        else audits.push(i);
      } else if (existant && Number(existant.rev) !== c.revBase) {
        resultats[i] = { statut: 'conflit', table: c.table, id: c.id, actuel: versEnregistrement(existant) };
      } else acceptes.push(i);
    });
    const ecrire = async (indices: number[], sql: (t: string) => string): Promise<void> => {
      if (indices.length === 0) return;
      const lot = indices.map((i) => corps.changements[i]).filter((c): c is NonNullable<typeof c> => c !== undefined);
      const rendus = await tx.requete<{ tbl: string; id: string; rev: number | string | bigint }>(sql('t'), [
        lot.map((c) => c.table),
        lot.map((c) => c.id),
        lot.map((c) => c.supprime),
        lot.map((c) => c.contenu),
        session.id,
        maj,
      ]);
      const revs = new Map(rendus.map((r) => [`${r.tbl}\u0000${r.id}`, Number(r.rev)]));
      for (const i of indices) {
        const c = corps.changements[i];
        const rev = c ? revs.get(`${c.table}\u0000${c.id}`) : undefined;
        if (!c || rev === undefined) throw new Error('enregistrement non écrit');
        resultats[i] = { statut: 'accepte', table: c.table, id: c.id, rev };
      }
    };
    const source = `FROM (SELECT * FROM unnest($1::text[], $2::text[], $3::boolean[], $4::text[]) WITH ORDINALITY AS u(tbl, id, supprime, contenu, ord) ORDER BY ord) t`;
    await ecrire(acceptes, () =>
      `INSERT INTO enregistrements (tbl, id, rev, supprime, contenu, maj_le, session_id)
       SELECT t.tbl, t.id, nextval('revisions'), t.supprime, t.contenu, $6::timestamptz, $5::uuid ${source}
       ON CONFLICT (tbl, id) DO UPDATE SET rev = EXCLUDED.rev, supprime = EXCLUDED.supprime,
         contenu = EXCLUDED.contenu, maj_le = EXCLUDED.maj_le, session_id = EXCLUDED.session_id
       RETURNING tbl, id, rev`,
    );
    await ecrire(audits, () =>
      `INSERT INTO enregistrements (tbl, id, rev, supprime, contenu, maj_le, session_id)
       SELECT t.tbl, t.id, nextval('revisions'), false, t.contenu, $6::timestamptz, $5::uuid ${source}
       ON CONFLICT (tbl, id) DO NOTHING
       RETURNING tbl, id, rev`,
    );
    const piecesSupprimees = acceptes.flatMap((i) => {
      const c = corps.changements[i];
      return c && c.table === 'piecesJointes' && c.supprime ? [c.id] : [];
    });
    if (piecesSupprimees.length > 0) {
      await tx.requete('DELETE FROM morceaux_pieces WHERE piece_id = ANY($1::text[])', [piecesSupprimees]);
    }
    return reponseJson({ resultats: resultats.filter((r): r is ResultatPush => r !== null) });
  });
}

export async function restaurer(req: Request, env: Environnement): Promise<Response> {
  const corps = await lireCorps(req, schemaRequeteRestauration);
  return env.base.transaction(async (tx) => {
    await exigerSession(tx, req, env.maintenant());
    await tx.requete('SELECT pg_advisory_xact_lock($1)', [VERROU_PUSH]);
    const courante = await lireGeneration(tx);
    if (courante !== corps.generation) {
      // Même restauration rejouée (réponse perdue, autre onglet) : déjà appliquée.
      const [c] = await tx.requete<{ derniere_restauration: string | null }>('SELECT derniere_restauration FROM compte WHERE id = 1');
      if (c?.derniere_restauration === corps.restaurationId) return reponseJson({ generation: courante });
      throw perimee();
    }
    await tx.requete("DELETE FROM enregistrements WHERE tbl <> 'audit'");
    await tx.requete('DELETE FROM morceaux_pieces');
    const [c] = await tx.requete<{ generation: number }>('UPDATE compte SET generation = generation + 1, derniere_restauration = $1 WHERE id = 1 RETURNING generation', [corps.restaurationId]);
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
