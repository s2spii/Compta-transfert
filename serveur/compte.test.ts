// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { normaliserCodeSecours } from '../src/securite/clesSynchro';
import type { Base } from './base';
import type { Environnement } from './routeur';
import { appeler } from './test/requetes';
import { creerBasePglite } from './test/basePglite';

const CODE = 'code-inscription-test';
const SECOURS = 'ABCD-EFGH-JKMN-PQRS';
let base: Base;
let horloge: number;
let env: Environnement;

const creation = (extra: Record<string, unknown> = {}) => ({
  codeInscription: CODE,
  sel: 'c2VsLXRlc3Q=',
  iterations: 600000,
  cleConnexion: 'cle-connexion-A',
  cleDonneesEmballee: 'emballee-A',
  codeSecours: SECOURS,
  nomAppareil: 'Appareil A',
  ...extra,
});
const connexion = (cle: string, nom = 'Appareil B') => ({ cleConnexion: cle, nomAppareil: nom });
const secours = (extra: Record<string, unknown> = {}) => ({
  codeSecours: SECOURS,
  sel: 'bm91dmVhdQ==',
  iterations: 600000,
  cleConnexion: 'cle-connexion-N',
  cleDonneesEmballee: 'emballee-N',
  nomAppareil: 'Appareil N',
  ...extra,
});

beforeEach(async () => {
  base = await creerBasePglite();
  horloge = Date.parse('2026-12-02T10:00:00Z');
  env = { base, codeInscription: CODE, maintenant: () => new Date(horloge) };
});
afterEach(async () => {
  await base.fermer();
});

async function creerCompte() {
  const r = await appeler(env, 'POST', '/api/compte', creation());
  expect(r.statut).toBe(201);
  return r;
}

describe('compte et sessions', () => {
  it('santé sans accès à la base', async () => {
    const envCasse: Environnement = { ...env, base: { ...base, requete: () => Promise.reject(new Error('non')), transaction: () => Promise.reject(new Error('non')) } };
    expect(await appeler(envCasse, 'GET', '/api/sante')).toMatchObject({ statut: 200, corps: { ok: true } });
  });

  it('GET /api/compte : absent puis présent', async () => {
    expect((await appeler(env, 'GET', '/api/compte')).corps).toEqual({ existe: false });
    await creerCompte();
    expect((await appeler(env, 'GET', '/api/compte')).corps).toEqual({
      existe: true,
      sel: 'c2VsLXRlc3Q=',
      iterations: 600000,
      generation: 1,
      creeLe: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) as unknown,
    });
  });

  it('création : mauvais code → 403, bon code → 201 + cookie, seconde création → 409', async () => {
    expect(await appeler(env, 'POST', '/api/compte', creation({ codeInscription: 'faux' }))).toMatchObject({ statut: 403, corps: { code: 'code_invalide' } });
    const sansCode: Environnement = { ...env, codeInscription: undefined };
    expect((await appeler(sansCode, 'POST', '/api/compte', creation())).statut).toBe(403);
    const ok = await creerCompte();
    expect(ok.cookie).toMatch(/^ct_session=.+/);
    expect(ok.corps).toMatchObject({ cleDonneesEmballee: 'emballee-A', generation: 1 });
    expect(await appeler(env, 'POST', '/api/compte', creation())).toMatchObject({ statut: 409, corps: { code: 'compte_existant' } });
  });

  it('ne stocke ni la clé de connexion ni le code de secours en clair', async () => {
    await creerCompte();
    const [c] = await base.requete<{ hachage_connexion: string; hachage_secours: string }>('SELECT * FROM compte');
    expect(c?.hachage_connexion).toMatch(/^pbkdf2-sha256\$/);
    expect(c?.hachage_secours).toMatch(/^pbkdf2-sha256\$/);
    expect(JSON.stringify(c)).not.toContain('cle-connexion-A');
    expect(JSON.stringify(c)).not.toContain(normaliserCodeSecours(SECOURS));
  });

  it('connexion : mauvaise clé → 401 ; 5 échecs → 429 temporise avec reessayerDansMs = 30000', async () => {
    await creerCompte();
    for (let i = 0; i < 5; i++) {
      expect(await appeler(env, 'POST', '/api/session', connexion('mauvaise'))).toMatchObject({ statut: 401, corps: { code: 'identifiants_invalides' } });
    }
    expect(await appeler(env, 'POST', '/api/session', connexion('cle-connexion-A'))).toMatchObject({
      statut: 429,
      corps: { code: 'temporise', reessayerDansMs: 30000 },
    });
    horloge += 30_001;
    const ok = await appeler(env, 'POST', '/api/session', connexion('cle-connexion-A'));
    expect(ok.statut).toBe(200);
    // Un succès efface le compteur.
    expect((await base.requete('SELECT * FROM tentatives')).length).toBe(0);
  });

  it('connexion sans compte : 401 identique et échecs comptés', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await appeler(env, 'POST', '/api/session', connexion('x'))).statut).toBe(401);
    }
    expect((await appeler(env, 'POST', '/api/session', connexion('x'))).statut).toBe(429);
  });

  it('le cookie ouvre les routes protégées ; sans cookie → 401 non_connecte', async () => {
    expect(await appeler(env, 'GET', '/api/appareils')).toMatchObject({ statut: 401, corps: { code: 'non_connecte' } });
    const { cookie } = await creerCompte();
    const r = await appeler(env, 'GET', '/api/appareils', undefined, cookie);
    expect(r.statut).toBe(200);
    expect(r.corps).toEqual([expect.objectContaining({ nom: 'Appareil A', courant: true })]);
  });

  it('la session glisse : prolongée après plus d’un jour avec cookie ré-émis, expirée après 90 jours d’inactivité', async () => {
    const { cookie } = await creerCompte();
    // Moins d'un jour : pas de renouvellement, pas de nouveau cookie.
    horloge += 3600_000;
    expect((await appeler(env, 'GET', '/api/appareils', undefined, cookie)).cookie).toBeNull();
    horloge += 2 * 24 * 3600 * 1000;
    const r = await appeler(env, 'GET', '/api/appareils', undefined, cookie);
    expect(r.statut).toBe(200);
    expect(r.cookie).toBe(cookie);
    // Sans cookie ré-émis ici : 89 jours plus tard la session prolongée vit encore.
    horloge += 89 * 24 * 3600 * 1000;
    expect((await appeler(env, 'GET', '/api/appareils', undefined, cookie)).statut).toBe(200);
    horloge += 91 * 24 * 3600 * 1000;
    expect((await appeler(env, 'GET', '/api/appareils', undefined, cookie)).statut).toBe(401);
  });

  it('essais parallèles : sérialisés par verrou, au plus 5 vérifiés avant le 429', async () => {
    await creerCompte();
    const instructions: string[] = [];
    const espion: Base = {
      ...base,
      transaction: (fn) =>
        base.transaction((tx) =>
          fn({
            requete: (texte, p) => {
              instructions.push(texte);
              return tx.requete(texte, p);
            },
          }),
        ),
    };
    const envEspion: Environnement = { ...env, base: espion };
    const rs = await Promise.all(Array.from({ length: 10 }, () => appeler(envEspion, 'POST', '/api/session', connexion('mauvaise'))));
    expect(rs.filter((r) => r.statut === 401)).toHaveLength(5);
    expect(rs.filter((r) => r.statut === 429)).toHaveLength(5);
    expect(instructions.some((t) => t.includes('pg_advisory_xact_lock'))).toBe(true);
  });

  it('déconnexion : la session est supprimée et le cookie effacé', async () => {
    const { cookie } = await creerCompte();
    const r = await appeler(env, 'DELETE', '/api/session', undefined, cookie);
    expect(r.statut).toBe(200);
    expect(r.cookie).toBe('ct_session=');
    expect((await appeler(env, 'GET', '/api/appareils', undefined, cookie)).statut).toBe(401);
  });

  it('révoquer l’appareil B depuis A → B reçoit 401', async () => {
    const a = await creerCompte();
    const b = await appeler(env, 'POST', '/api/session', connexion('cle-connexion-A'));
    expect(b.statut).toBe(200);
    const liste = (await appeler(env, 'GET', '/api/appareils', undefined, a.cookie)).corps as { id: string; nom: string }[];
    expect(liste).toHaveLength(2);
    const idB = (b.corps as { appareilId: string }).appareilId;
    expect(liste.map((x) => x.id)).toContain(idB);
    expect((await appeler(env, 'DELETE', `/api/appareils/${idB}`, undefined, a.cookie)).statut).toBe(200);
    expect((await appeler(env, 'GET', '/api/appareils', undefined, b.cookie)).statut).toBe(401);
    expect((await appeler(env, 'GET', '/api/appareils', undefined, a.cookie)).statut).toBe(200);
    expect((await appeler(env, 'DELETE', `/api/appareils/${idB}`, undefined, a.cookie)).statut).toBe(404);
    expect((await appeler(env, 'DELETE', '/api/appareils/pas-un-uuid', undefined, a.cookie)).statut).toBe(404);
  });

  it('changement de mot de passe : ancienne clé vérifiée, nouvelles valeurs servies', async () => {
    const { cookie } = await creerCompte();
    const corps = { ancienneCleConnexion: 'cle-connexion-A', sel: 'bm91dmVs', iterations: 700000, cleConnexion: 'cle-connexion-M', cleDonneesEmballee: 'emballee-M' };
    expect((await appeler(env, 'POST', '/api/compte/mot-de-passe', { ...corps, ancienneCleConnexion: 'fausse' }, cookie)).statut).toBe(401);
    expect((await appeler(env, 'POST', '/api/compte/mot-de-passe', corps)).statut).toBe(401);
    expect((await appeler(env, 'POST', '/api/compte/mot-de-passe', corps, cookie)).statut).toBe(200);
    expect((await appeler(env, 'GET', '/api/compte')).corps).toMatchObject({ sel: 'bm91dmVs', iterations: 700000 });
    expect((await appeler(env, 'POST', '/api/session', connexion('cle-connexion-A'))).statut).toBe(401);
    const n = await appeler(env, 'POST', '/api/session', connexion('cle-connexion-M'));
    expect(n.corps).toMatchObject({ cleDonneesEmballee: 'emballee-M' });
  });

  it('secours : code faux → 401 ; code juste → clés remplacées, anciennes sessions révoquées', async () => {
    const a = await creerCompte();
    expect(await appeler(env, 'POST', '/api/compte/secours', secours({ codeSecours: 'FAUX-FAUX' }))).toMatchObject({ statut: 401 });
    // Saisie tolérante : minuscules, espaces, O/0.
    const r = await appeler(env, 'POST', '/api/compte/secours', secours({ codeSecours: 'abcd efgh jkmn pqrs' }));
    expect(r.statut).toBe(200);
    expect(r.cookie).toMatch(/^ct_session=.+/);
    expect(r.corps).toMatchObject({ cleDonneesEmballee: 'emballee-N' });
    expect((await appeler(env, 'GET', '/api/appareils', undefined, a.cookie)).statut).toBe(401);
    expect((await appeler(env, 'GET', '/api/appareils', undefined, r.cookie)).statut).toBe(200);
    expect((await appeler(env, 'POST', '/api/session', connexion('cle-connexion-A'))).statut).toBe(401);
    expect((await appeler(env, 'POST', '/api/session', connexion('cle-connexion-N'))).statut).toBe(200);
  });

  it('secours réussi : les échecs de connexion sont aussi effacés', async () => {
    await creerCompte();
    for (let i = 0; i < 3; i++) await appeler(env, 'POST', '/api/session', connexion('mauvaise'));
    expect(await base.requete("SELECT echecs FROM tentatives WHERE cle = 'connexion'")).toEqual([{ echecs: 3 }]);
    expect((await appeler(env, 'POST', '/api/compte/secours', secours())).statut).toBe(200);
    expect(await base.requete('SELECT * FROM tentatives')).toEqual([]);
  });

  it('secours : temporisation après 5 échecs', async () => {
    await creerCompte();
    for (let i = 0; i < 5; i++) await appeler(env, 'POST', '/api/compte/secours', secours({ codeSecours: 'FAUX' }));
    expect(await appeler(env, 'POST', '/api/compte/secours', secours())).toMatchObject({ statut: 429, corps: { code: 'temporise' } });
  });

  it('remise à zéro avec le code de secours → GET /api/compte = {existe:false}', async () => {
    const a = await creerCompte();
    await base.requete("INSERT INTO enregistrements (tbl, id, rev, supprime, contenu) VALUES ('operations', '1', 1, false, 'x')");
    await base.requete("INSERT INTO morceaux_pieces (piece_id, indice, contenu) VALUES ('p', 0, '\\x00')");
    expect((await appeler(env, 'POST', '/api/compte/remise-a-zero', { codeSecours: 'faux' })).statut).toBe(401);
    expect((await appeler(env, 'POST', '/api/compte/remise-a-zero', { codeSecours: SECOURS })).statut).toBe(200);
    expect((await appeler(env, 'GET', '/api/compte')).corps).toEqual({ existe: false });
    for (const t of ['compte', 'sessions', 'enregistrements', 'morceaux_pieces', 'tentatives']) {
      expect(await base.requete(`SELECT * FROM ${t}`)).toHaveLength(0);
    }
    expect((await appeler(env, 'GET', '/api/appareils', undefined, a.cookie)).statut).toBe(401);
    expect((await appeler(env, 'POST', '/api/compte', creation())).statut).toBe(201);
  });

  it('POST sans en-tête CSRF → 403 csrf', async () => {
    expect(await appeler(env, 'POST', '/api/compte', creation(), null, { sansCsrf: true })).toMatchObject({ statut: 403, corps: { code: 'csrf' } });
  });

  it('corps invalide → 400 ; route inconnue → 404', async () => {
    expect((await appeler(env, 'POST', '/api/compte', { a: 1 })).statut).toBe(400);
    expect((await appeler(env, 'GET', '/api/inconnue')).statut).toBe(404);
  });

  it('une erreur interne ne renvoie aucun détail', async () => {
    const casse: Environnement = { ...env, base: { ...base, transaction: () => Promise.reject(new Error('secret SQL')) } };
    const { corps, statut } = await appeler(casse, 'GET', '/api/compte');
    expect(statut).toBe(500);
    expect(corps).toEqual({ code: 'interne', message: 'Erreur interne du serveur.' });
  });
});
