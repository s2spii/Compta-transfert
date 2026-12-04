import { describe, expect, it } from 'vitest';
import { ENTITES_SYNCHRO } from './types';
import {
  schemaChangement,
  schemaEnregistrementServeur,
  schemaReponsePush,
  schemaRequetePush,
  TABLE_DE_ENTITE,
  TABLES_SYNCHRO,
  TAILLE_MAX_CONTENU,
} from './synchro';

const changement = { table: 'operations', id: 'a', revBase: 0, supprime: false, contenu: 'abc' };

describe('protocole de synchronisation', () => {
  it('schemaChangement accepte un changement valide', () => {
    expect(schemaChangement.safeParse(changement).success).toBe(true);
  });

  it('schemaChangement refuse un contenu trop long et une table inconnue', () => {
    expect(schemaChangement.safeParse({ ...changement, contenu: 'x'.repeat(TAILLE_MAX_CONTENU + 1) }).success).toBe(false);
    expect(schemaChangement.safeParse({ ...changement, table: 'inconnue' }).success).toBe(false);
    expect(schemaChangement.safeParse({ ...changement, id: '' }).success).toBe(false);
    expect(schemaChangement.safeParse({ ...changement, revBase: -1 }).success).toBe(false);
  });

  it('schemaRequetePush limite à 500 changements et exige une génération ≥ 1', () => {
    expect(schemaRequetePush.safeParse({ generation: 1, changements: Array(500).fill(changement) }).success).toBe(true);
    expect(schemaRequetePush.safeParse({ generation: 1, changements: Array(501).fill(changement) }).success).toBe(false);
    expect(schemaRequetePush.safeParse({ generation: 0, changements: [] }).success).toBe(false);
  });

  it('schemaReponsePush distingue accepté et conflit', () => {
    const actuel = { table: 'depots', id: 'd', rev: 2, supprime: false, contenu: '' };
    expect(schemaEnregistrementServeur.safeParse(actuel).success).toBe(true);
    const ok = schemaReponsePush.safeParse({
      resultats: [
        { statut: 'accepte', table: 'depots', id: 'd', rev: 3 },
        { statut: 'conflit', table: 'depots', id: 'd', actuel },
      ],
    });
    expect(ok.success).toBe(true);
    expect(schemaReponsePush.safeParse({ resultats: [{ statut: 'autre', table: 'depots', id: 'd' }] }).success).toBe(false);
  });

  it('TABLE_DE_ENTITE couvre chaque entité synchronisable', () => {
    for (const e of ENTITES_SYNCHRO) expect(TABLES_SYNCHRO).toContain(TABLE_DE_ENTITE[e]);
    expect(ENTITES_SYNCHRO).toContain('audit');
  });
});
