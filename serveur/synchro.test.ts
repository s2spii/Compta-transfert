// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ENTETE_CSRF, LIMITE_PULL, TAILLE_MORCEAU_PIECE, type Changement, type ReponsePull, type ReponsePush } from '../src/domaine/synchro';
import type { Base } from './base';
import { traiterRequete, type Environnement } from './routeur';
import { OCTETS_MAX_PAGE_PULL } from './synchro';
import { creerBasePglite } from './test/basePglite';
import { ORIGINE_TEST, appeler } from './test/requetes';

let base: Base;
let env: Environnement;
let cookie: string;

beforeEach(async () => {
  base = await creerBasePglite();
  env = { base, codeInscription: 'code', maintenant: () => new Date('2026-12-02T10:00:00Z') };
  const r = await appeler(env, 'POST', '/api/compte', {
    codeInscription: 'code', sel: 'c2Vs', iterations: 600000, cleConnexion: 'cle', cleDonneesEmballee: 'emb', codeSecours: 'ABCD-EFGH-JKMN-PQRS', nomAppareil: 'A',
  });
  expect(r.statut).toBe(201);
  cookie = r.cookie ?? '';
});
afterEach(async () => {
  await base.fermer();
});

const chg = (id: string, revBase = 0, extra: Partial<Changement> = {}): Changement => ({ table: 'operations', id, revBase, supprime: false, contenu: 'Y29udGVudQ==', ...extra });
const pousser = async (changements: Changement[], generation = 1) => appeler(env, 'POST', '/api/synchro', { generation, changements }, cookie);
const tirer = async (depuis = 0, generation = 1) => appeler(env, 'GET', `/api/synchro?depuis=${depuis}&generation=${generation}`, undefined, cookie);

async function brut(methode: string, chemin: string, corps?: Uint8Array) {
  const init: RequestInit = { method: methode, headers: { Origin: ORIGINE_TEST, [ENTETE_CSRF]: '1', Cookie: cookie, 'Content-Type': 'application/octet-stream' } };
  if (corps) init.body = corps as Uint8Array<ArrayBuffer>;
  return traiterRequete(new Request(`${ORIGINE_TEST}${chemin}`, init), env);
}

describe('synchro serveur', () => {
  it('exige une session', async () => {
    expect((await appeler(env, 'GET', '/api/synchro?depuis=0&generation=1')).statut).toBe(401);
  });

  it('push accepté puis pull renvoie l’enregistrement avec sa rev', async () => {
    const r = await pousser([chg('a')]);
    expect(r.statut).toBe(200);
    expect((r.corps as ReponsePush).resultats[0]).toMatchObject({ statut: 'accepte', rev: 1 });
    const pull = (await tirer()).corps as ReponsePull;
    expect(pull.enregistrements[0]).toMatchObject({ table: 'operations', id: 'a', rev: 1, supprime: false });
    expect(pull).toMatchObject({ termine: true, curseur: 1 });
  });

  it('revBase périmée → conflit portant la version serveur', async () => {
    await pousser([chg('a')]);
    const r = (await pousser([chg('a', 5, { contenu: 'bmV3' })])).corps as ReponsePush;
    expect(r.resultats[0]).toMatchObject({ statut: 'conflit', actuel: { rev: 1, contenu: 'Y29udGVudQ==' } });
    const ok = (await pousser([chg('a', 1, { contenu: 'bmV3' })])).corps as ReponsePush;
    expect(ok.resultats[0]).toMatchObject({ statut: 'accepte', rev: 2 });
  });

  it('création concurrente (revBase 0 sur un id existant) → conflit', async () => {
    await pousser([chg('a')]);
    const r = (await pousser([chg('a', 0)])).corps as ReponsePush;
    expect(r.resultats[0]).toMatchObject({ statut: 'conflit', actuel: { rev: 1 } });
  });

  it('audit : doublon ignoré, jamais de conflit', async () => {
    const a = chg('x', 0, { table: 'audit' });
    const r1 = (await pousser([a])).corps as ReponsePush;
    const r2 = (await pousser([{ ...a, contenu: 'autre' }])).corps as ReponsePush;
    expect(r1.resultats[0]).toMatchObject({ statut: 'accepte', rev: 1 });
    expect(r2.resultats[0]).toMatchObject({ statut: 'accepte', rev: 1 });
    expect(((await tirer()).corps as ReponsePull).enregistrements).toHaveLength(1);
  });

  it('pull paginé : 1 200 lignes → 3 pages, curseurs croissants, termine à la dernière', async () => {
    for (let i = 0; i < 12; i++) {
      await pousser(Array.from({ length: 100 }, (_, j) => chg(`o${i * 100 + j}`)));
    }
    let depuis = 0;
    const pages: ReponsePull[] = [];
    for (;;) {
      const p = (await tirer(depuis)).corps as ReponsePull;
      pages.push(p);
      depuis = p.curseur;
      if (p.termine) break;
    }
    expect(pages.map((p) => p.enregistrements.length)).toEqual([LIMITE_PULL, LIMITE_PULL, 200]);
    expect(pages.map((p) => p.termine)).toEqual([false, false, true]);
    expect(pages.map((p) => p.curseur)).toEqual([500, 1000, 1200]);
  });

  it('pull plafonné en octets : la page s’arrête vers 4 Mo, toujours au moins un enregistrement, curseur juste', async () => {
    const Mo = 1024 * 1024;
    expect(OCTETS_MAX_PAGE_PULL).toBe(4 * Mo);
    const inserer = (id: string, octets: number) =>
      base.requete("INSERT INTO enregistrements (tbl, id, rev, supprime, contenu) VALUES ('operations', $1, nextval('revisions'), false, repeat('A', $2))", [id, octets]);
    // Cinq enregistrements de 1 Mo, un de 5 Mo (plus gros que le plafond à lui seul), puis un petit.
    for (let i = 1; i <= 5; i++) await inserer(`g${i}`, Mo);
    await inserer('enorme', 5 * Mo);
    await inserer('petit', 10);
    const pages: ReponsePull[] = [];
    let depuis = 0;
    for (;;) {
      const p = (await tirer(depuis)).corps as ReponsePull;
      pages.push(p);
      depuis = p.curseur;
      if (p.termine) break;
    }
    expect(pages.map((p) => p.enregistrements.map((e) => e.id))).toEqual([['g1', 'g2', 'g3', 'g4'], ['g5'], ['enorme'], ['petit']]);
    expect(pages.map((p) => p.termine)).toEqual([false, false, false, true]);
    expect(pages.map((p) => p.curseur)).toEqual([4, 5, 6, 7]);
    for (const p of pages) expect(p.enregistrements.every((e) => e.contenu.length > 0)).toBe(true);
  });

  it('deux push concurrents produisent des rev sans trou visible par un pull intercalé', async () => {
    const vus = new Set<number>();
    let depuis = 0;
    const lot = (p: string) => pousser(Array.from({ length: 20 }, (_, i) => chg(`${p}${i}`)));
    const pulls = (async () => {
      for (let i = 0; i < 6; i++) {
        const p = (await tirer(depuis)).corps as ReponsePull;
        p.enregistrements.forEach((e) => vus.add(e.rev));
        depuis = p.curseur;
      }
    })();
    await Promise.all([lot('a'), lot('b'), pulls]);
    const p = (await tirer(depuis)).corps as ReponsePull;
    p.enregistrements.forEach((e) => vus.add(e.rev));
    expect([...vus].sort((x, y) => x - y)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
  });

  it('génération périmée → 409 sur pull, push et pièce', async () => {
    expect(await tirer(0, 2)).toMatchObject({ statut: 409, corps: { code: 'generation_perimee' } });
    expect(await pousser([chg('a')], 2)).toMatchObject({ statut: 409, corps: { code: 'generation_perimee' } });
    expect((await brut('PUT', '/api/pieces/p/0?generation=2', new Uint8Array(3))).status).toBe(409);
  });

  it('restauration : génération +1, enregistrements vidés, ancien push → 409 generation_perimee', async () => {
    await pousser([chg('a')]);
    expect(await appeler(env, 'POST', '/api/synchro/restauration', { generation: 2, restaurationId: 'r-0' }, cookie)).toMatchObject({ statut: 409 });
    const r = await appeler(env, 'POST', '/api/synchro/restauration', { generation: 1, restaurationId: 'r-1' }, cookie);
    expect(r).toMatchObject({ statut: 200, corps: { generation: 2 } });
    expect(await pousser([chg('b')], 1)).toMatchObject({ statut: 409, corps: { code: 'generation_perimee' } });
    expect(((await tirer(0, 2)).corps as ReponsePull).enregistrements).toEqual([]);
  });

  it('restauration idempotente : même identifiant rejoué → 200 sans nouvelle génération ; autre identifiant → 409', async () => {
    await pousser([chg('a')]);
    const demande = (generation: number, restaurationId: string) => appeler(env, 'POST', '/api/synchro/restauration', { generation, restaurationId }, cookie);
    expect(await demande(1, 'r-A')).toMatchObject({ statut: 200, corps: { generation: 2 } });
    expect(await demande(1, 'r-A')).toMatchObject({ statut: 200, corps: { generation: 2 } });
    expect(await base.requete('SELECT generation, derniere_restauration FROM compte')).toEqual([{ generation: 2, derniere_restauration: 'r-A' }]);
    expect(await demande(1, 'r-B')).toMatchObject({ statut: 409, corps: { code: 'generation_perimee' } });
    expect(await demande(2, 'r-B')).toMatchObject({ statut: 200, corps: { generation: 3 } });
    expect(await demande(1, 'r-A')).toMatchObject({ statut: 409 });
  });

  it('pièce : PUT puis GET identique ; pierre tombale → morceaux supprimés ; morceau trop gros → 413', async () => {
    const octets = Uint8Array.from([1, 2, 3, 250]);
    expect((await brut('PUT', '/api/pieces/p1/0?generation=1', octets)).status).toBe(200);
    expect((await brut('PUT', '/api/pieces/p1/0?generation=1', octets)).status).toBe(200);
    const lu = await brut('GET', '/api/pieces/p1/0');
    expect(new Uint8Array(await lu.arrayBuffer())).toEqual(octets);
    expect((await brut('GET', '/api/pieces/p1/1')).status).toBe(404);
    expect((await brut('GET', '/api/pieces/p1/abc')).status).toBe(400);
    expect((await brut('GET', '/api/pieces/p1/-1')).status).toBe(400);
    expect((await brut('PUT', '/api/pieces/p1/1?generation=1', new Uint8Array(TAILLE_MORCEAU_PIECE + 65))).status).toBe(413);
    await pousser([chg('p1', 0, { table: 'piecesJointes' })]);
    await pousser([chg('p1', 1, { table: 'piecesJointes', supprime: true, contenu: '' })]);
    expect((await brut('GET', '/api/pieces/p1/0')).status).toBe(404);
  });

  it('audit : jamais réécrit, supprime refusé ; restauration conserve l’audit et vide les morceaux', async () => {
    await pousser([chg('x', 0, { table: 'audit', contenu: 'premier' }), chg('o')]);
    await pousser([chg('x', 0, { table: 'audit', contenu: 'second' })]);
    const avant = ((await tirer()).corps as ReponsePull).enregistrements.find((e) => e.id === 'x');
    expect(avant).toMatchObject({ contenu: 'premier', rev: 2 });
    expect((await pousser([chg('y', 0, { table: 'audit', supprime: true })])).statut).toBe(400);
    await brut('PUT', '/api/pieces/p/0?generation=1', new Uint8Array(5));
    await appeler(env, 'POST', '/api/synchro/restauration', { generation: 1, restaurationId: 'r-1' }, cookie);
    const apres = ((await tirer(0, 2)).corps as ReponsePull).enregistrements;
    expect(apres.map((e) => e.id)).toEqual(['x']);
    expect(await base.requete('SELECT 1 FROM morceaux_pieces')).toEqual([]);
  });

  it('lot de 500 changements : tous acceptés, revs strictement croissantes dans l’ordre ; doublon dans le lot → 400', async () => {
    const lot = Array.from({ length: 500 }, (_, i) => chg(`m${i}`, 0, { table: i % 7 === 0 ? 'audit' : 'operations' }));
    const r = (await pousser(lot)).corps as ReponsePush;
    expect(r.resultats).toHaveLength(500);
    expect(r.resultats.every((x) => x.statut === 'accepte')).toBe(true);
    const ops = r.resultats.filter((x) => x.table === 'operations').map((x) => (x.statut === 'accepte' ? x.rev : 0));
    expect(ops.every((v, i) => i === 0 || v > (ops[i - 1] ?? 0))).toBe(true);
    expect((await pousser([chg('d'), chg('d')])).statut).toBe(400);
  });

  it('espace : octets > 0 après un push', async () => {
    expect((await appeler(env, 'GET', '/api/synchro/espace', undefined, cookie)).corps).toMatchObject({ octets: 0 });
    await pousser([chg('a')]);
    await brut('PUT', '/api/pieces/p/0?generation=1', new Uint8Array(100));
    const r = await appeler(env, 'GET', '/api/synchro/espace', undefined, cookie);
    expect(r.corps).toMatchObject({ octets: 112, quotaOctets: 512 * 1024 * 1024 });
  });
});
