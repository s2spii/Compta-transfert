// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ErreurHttp, cookieSession, lireCookie, lireCorps, reponseErreur, reponseJson, verifierAntiCsrf } from './http';

const post = (headers: Record<string, string>) => new Request('https://a.test/api/x', { method: 'POST', headers });
const refuse = (headers: Record<string, string>) => () => verifierAntiCsrf(post(headers));
const CSRF = { 'X-Compta-Transfert': '1' };

describe('http serveur', () => {
  it('anti-CSRF : POST sans en-tête ou d’une autre origine → 403 csrf ; GET libre', () => {
    expect(() => verifierAntiCsrf(post({ Origin: 'https://a.test' }))).toThrow(expect.objectContaining({ statut: 403, code: 'csrf' }));
    expect(() => verifierAntiCsrf(post({ Origin: 'https://b.test', 'X-Compta-Transfert': '1' }))).toThrow();
    expect(() => verifierAntiCsrf(post({ Origin: 'https://a.test', 'X-Compta-Transfert': '1' }))).not.toThrow();
    expect(() => verifierAntiCsrf(new Request('https://a.test/api/x'))).not.toThrow();
  });

  it('anti-CSRF : Origin absente ou « null » acceptée seulement avec Sec-Fetch-Site: same-origin (WebKit, no-referrer)', () => {
    const csrf = expect.objectContaining({ statut: 403, code: 'csrf' }) as unknown;
    expect(refuse({ ...CSRF, 'Sec-Fetch-Site': 'same-origin' })).not.toThrow();
    expect(refuse({ ...CSRF, Origin: 'null', 'Sec-Fetch-Site': 'same-origin' })).not.toThrow();
    expect(refuse({ ...CSRF, Origin: 'null' })).toThrow(csrf);
    expect(refuse({ ...CSRF })).toThrow(csrf);
    expect(refuse({ ...CSRF, 'Sec-Fetch-Site': 'cross-site' })).toThrow(csrf);
    expect(refuse({ ...CSRF, Origin: 'null', 'Sec-Fetch-Site': 'same-site' })).toThrow(csrf);
    // Une Origin présente et différente n'est jamais rattrapée par Sec-Fetch-Site.
    expect(refuse({ ...CSRF, Origin: 'https://b.test', 'Sec-Fetch-Site': 'same-origin' })).toThrow(csrf);
    // L'en-tête personnalisé reste exigé dans tous les cas.
    expect(refuse({ Origin: 'null', 'Sec-Fetch-Site': 'same-origin' })).toThrow(csrf);
    expect(refuse({ 'Sec-Fetch-Site': 'same-origin' })).toThrow(csrf);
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

  it('reponseErreur : journal d’une erreur interne avec nom, SQLSTATE et message tronqué, chaîne de connexion masquée', () => {
    const espion = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const e = Object.assign(
        new Error(`échec de connexion à postgres://proprietaire:motdepasse@hote.neon.tech/base?sslmode=require puis postgresql://u:p2@autre.hote/b\n${'x'.repeat(400)}`),
        { name: 'NeonDbError', code: '28P01' },
      );
      expect(reponseErreur(e).status).toBe(500);
      const journal = espion.mock.calls.flat().map(String).join(' ');
      expect(journal).toContain('NeonDbError');
      expect(journal).toContain('28P01');
      expect(journal).toContain('échec de connexion à [chaîne de connexion masquée]');
      for (const secret of ['motdepasse', 'hote.neon.tech', 'proprietaire', 'p2@', 'autre.hote', 'postgres://', 'postgresql://']) {
        expect(journal).not.toContain(secret);
      }
      expect(journal).not.toContain('\n');
      expect(journal.length).toBeLessThan(300);

      espion.mockClear();
      reponseErreur('pas une erreur');
      expect(espion.mock.calls.flat().map(String).join(' ')).toContain('string');
    } finally {
      espion.mockRestore();
    }
  });
});
