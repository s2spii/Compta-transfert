import { afterEach, describe, expect, it } from 'vitest';
import { ErreurApi, ErreurReseau, clientApi, creerClientApi, definirClientApi } from './client';
import { creerServeurDeTest } from '@/test/serveurSynchro';

const creation = (codeInscription: string) => ({
  codeInscription,
  sel: 'c2Vs',
  iterations: 600000,
  cleConnexion: 'cle-connexion',
  cleDonneesEmballee: 'emballee',
  codeSecours: 'ABCD-EFGH-JKMN-PQRS',
  nomAppareil: 'Appareil A',
});

let fermeture: (() => Promise<void>) | null = null;
afterEach(async () => {
  definirClientApi(null);
  await fermeture?.();
  fermeture = null;
});

describe('client API de synchro', () => {
  it('crée un compte, se connecte et tire un pull vide', async () => {
    const s = await creerServeurDeTest();
    fermeture = s.fermer;
    const a = s.nouveauClient();
    expect(await a.etatCompte()).toEqual({ existe: false });
    const rep = await a.creerCompte(creation(s.codeInscription));
    expect(rep.generation).toBe(1);
    const pull = await a.pull(0, rep.generation);
    expect(pull).toMatchObject({ enregistrements: [], termine: true, generation: 1 });

    const b = s.nouveauClient();
    await expect(b.pull(0, 1)).rejects.toMatchObject({ statut: 401, code: 'non_connecte' });
    const co = await b.connexion({ cleConnexion: 'cle-connexion', nomAppareil: 'B' });
    expect(co.cleDonneesEmballee).toBe('emballee');
    expect((await b.appareils()).length).toBe(2);
    await b.deconnexion();
    await expect(b.appareils()).rejects.toBeInstanceOf(ErreurApi);
  });

  it('envoie et relit un morceau, espace et restauration', async () => {
    const s = await creerServeurDeTest();
    fermeture = s.fermer;
    const a = s.nouveauClient();
    const { generation } = await a.creerCompte(creation(s.codeInscription));
    await a.envoyerMorceau('p/1', 0, new Uint8Array([1, 2, 3]), generation);
    expect(Array.from(await a.lireMorceau('p/1', 0))).toEqual([1, 2, 3]);
    expect((await a.espace()).octets).toBeGreaterThan(0);
    const push = await a.push({ generation, changements: [{ table: 'operations', id: 'o1', revBase: 0, supprime: false, contenu: 'x' }] });
    expect(push.resultats[0]?.statut).toBe('accepte');
    expect(await a.restaurationCompte(generation, 'r-1')).toEqual({ generation: 2 });
  });

  it('réseau coupé : ErreurReseau, puis rétabli', async () => {
    const s = await creerServeurDeTest();
    fermeture = s.fermer;
    const a = s.nouveauClient();
    s.couperReseau(a, true);
    await expect(a.etatCompte()).rejects.toBeInstanceOf(ErreurReseau);
    s.couperReseau(a, false);
    expect(await a.etatCompte()).toEqual({ existe: false });
  });

  it('429 : ErreurApi temporise avec reessayerDansMs', async () => {
    const s = await creerServeurDeTest();
    fermeture = s.fermer;
    const a = s.nouveauClient();
    await a.creerCompte(creation(s.codeInscription));
    const b = s.nouveauClient();
    let erreur: unknown;
    for (let i = 0; i < 8 && !(erreur instanceof ErreurApi && erreur.code === 'temporise'); i++) {
      erreur = await b.connexion({ cleConnexion: 'mauvaise', nomAppareil: 'B' }).catch((e: unknown) => e);
    }
    expect(erreur).toBeInstanceOf(ErreurApi);
    expect(erreur).toMatchObject({ statut: 429, code: 'temporise' });
    expect((erreur as ErreurApi).reessayerDansMs).toBeGreaterThan(0);
  });

  it('clientApi() est paresseux et remplaçable', async () => {
    const s = await creerServeurDeTest();
    fermeture = s.fermer;
    const a = s.nouveauClient();
    definirClientApi(a);
    expect(clientApi()).toBe(a);
  });

  it('une requête qui ne revient jamais échoue en ErreurReseau après le délai', async () => {
    const client = creerClientApi({ delaiMs: 20, fetch: () => new Promise<Response>(() => undefined) });
    await expect(client.etatCompte()).rejects.toBeInstanceOf(ErreurReseau);
  });

  it("un corps de réponse qui ne se termine jamais échoue aussi en ErreurReseau", async () => {
    const enTetesSeuls = () =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => new Promise<unknown>(() => undefined),
        arrayBuffer: () => new Promise<ArrayBuffer>(() => undefined),
      } as unknown as Response);
    const client = creerClientApi({ delaiMs: 20, fetch: enTetesSeuls });
    await expect(client.etatCompte()).rejects.toBeInstanceOf(ErreurReseau);
    await expect(client.lireMorceau('p', 0)).rejects.toBeInstanceOf(ErreurReseau);
  });
});
