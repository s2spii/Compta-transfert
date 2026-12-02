// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { demarrerServeurLocal } from './serveur-local';

let ferme: (() => Promise<void>) | null = null;
afterEach(async () => {
  await ferme?.();
  ferme = null;
});

describe('serveur local', () => {
  it('répond sur /api/sante et /api/compte avec une base en mémoire', async () => {
    const { url, fermer } = await demarrerServeurLocal({ port: 0, apiSeule: true });
    ferme = fermer;
    expect(await (await fetch(`${url}/api/sante`)).json()).toEqual({ ok: true });
    expect(await (await fetch(`${url}/api/compte`)).json()).toEqual({ existe: false });
  });

  it('en mode api seule, le reste renvoie 404', async () => {
    const { url, fermer } = await demarrerServeurLocal({ port: 0, apiSeule: true });
    ferme = fermer;
    expect((await fetch(`${url}/`)).status).toBe(404);
  });
});
