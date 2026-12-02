// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ErreurHttp, cookieSession, lireCookie, lireCorps, reponseErreur, reponseJson, verifierAntiCsrf } from './http';

const post = (headers: Record<string, string>) => new Request('https://a.test/api/x', { method: 'POST', headers });

describe('http serveur', () => {
  it('anti-CSRF : POST sans en-tête ou d’une autre origine → 403 csrf ; GET libre', () => {
    expect(() => verifierAntiCsrf(post({ Origin: 'https://a.test' }))).toThrow(expect.objectContaining({ statut: 403, code: 'csrf' }));
    expect(() => verifierAntiCsrf(post({ Origin: 'https://b.test', 'X-Compta-Transfert': '1' }))).toThrow();
    expect(() => verifierAntiCsrf(post({ Origin: 'https://a.test', 'X-Compta-Transfert': '1' }))).not.toThrow();
    expect(() => verifierAntiCsrf(new Request('https://a.test/api/x'))).not.toThrow();
  });

  it('lireCorps refuse un corps trop gros (413) ou invalide (400)', async () => {
    const schema = z.object({ a: z.number() });
    const req = (corps: string) => new Request('https://a.test/api/x', { method: 'POST', body: corps });
    await expect(lireCorps(req('{"a":1}'), schema)).resolves.toEqual({ a: 1 });
    await expect(lireCorps(req('{"a":1,"b":"xxxxxxxxxx"}'), schema, 5)).rejects.toMatchObject({ statut: 413, code: 'trop_volumineux' });
    await expect(lireCorps(req('{"a":"x"}'), schema)).rejects.toMatchObject({ statut: 400, code: 'requete_invalide' });
    await expect(lireCorps(req('pas du json'), schema)).rejects.toMatchObject({ statut: 400, code: 'requete_invalide' });
  });

  it('lireCorps refuse selon Content-Length annoncé', async () => {
    const req = new Request('https://a.test/api/x', { method: 'POST', body: '{}', headers: { 'Content-Length': '999999999' } });
    await expect(lireCorps(req, z.object({}))).rejects.toMatchObject({ statut: 413 });
  });

  it('lireCorps coupe un flux sans Content-Length dès que la limite est dépassée', async () => {
    let lus = 0;
    const flux = new ReadableStream<Uint8Array>({
      pull(c) {
        lus++;
        c.enqueue(new Uint8Array(10));
        if (lus > 1000) c.close();
      },
    });
    const req = new Request('https://a.test/api/x', { method: 'POST', body: flux, duplex: 'half' } as RequestInit);
    await expect(lireCorps(req, z.object({}), 50)).rejects.toMatchObject({ statut: 413, code: 'trop_volumineux' });
    expect(lus).toBeLessThan(100);
  });

  it('cookieSession porte HttpOnly, Secure, SameSite=Strict, Path=/api', () => {
    expect(cookieSession('j')).toMatch(/ct_session=j; Path=\/api; HttpOnly; Secure; SameSite=Strict; Max-Age=7776000/);
    expect(cookieSession(null)).toMatch(/ct_session=; Path=\/api; HttpOnly; Secure; SameSite=Strict; Max-Age=0/);
  });

  it('lireCookie', () => {
    const req = new Request('https://a.test/', { headers: { Cookie: 'a=1; ct_session=jeton; b=2' } });
    expect(lireCookie(req, 'ct_session')).toBe('jeton');
    expect(lireCookie(req, 'absent')).toBeNull();
  });

  it('reponseJson : no-store', async () => {
    const r = reponseJson({ ok: true }, 201, { 'X-A': 'b' });
    expect(r.status).toBe(201);
    expect(r.headers.get('Cache-Control')).toBe('no-store');
    expect(r.headers.get('X-A')).toBe('b');
    expect(await r.json()).toEqual({ ok: true });
  });

  it('reponseErreur : erreur connue, inconnue sans fuite', async () => {
    const e = new ErreurHttp(429, 'temporise', 'Trop d’essais', 30000);
    const r = reponseErreur(e);
    expect(r.status).toBe(429);
    expect(await r.json()).toMatchObject({ code: 'temporise', reessayerDansMs: 30000 });
    const i = reponseErreur(new Error('secret SQL'));
    expect(i.status).toBe(500);
    const texte = await i.text();
    expect(texte).toContain('interne');
    expect(texte).not.toContain('secret SQL');
  });
});
