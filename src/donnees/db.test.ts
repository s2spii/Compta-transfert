import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { journaliser } from './audit';
import { creerBase, db, SCHEMA_V1, viderBase } from './db';
import { TABLES_SAUVEGARDEES } from '@/sauvegarde/format';

describe('base v2', () => {
  it('une base v1 existante passe en v2 sans perte', async () => {
    const nom = `test-v1-${crypto.randomUUID()}`;
    const v1 = new Dexie(nom);
    v1.version(1).stores(SCHEMA_V1);
    await v1.table('parametres').put({ cle: 'parametres', nomPoste: 'Ancien' });
    v1.close();
    const v2 = creerBase(nom);
    expect(await v2.table('parametres').get('parametres')).toMatchObject({ nomPoste: 'Ancien' });
    expect(await v2.synchro.count()).toBe(0);
    expect(await v2.revisionsSynchro.count()).toBe(0);
    v2.close();
    await Dexie.delete(nom);
  });

  it('chaque écriture d’audit ajoute une entrée d’outbox « audit »', async () => {
    await viderBase();
    await journaliser({ action: 'export', entite: 'systeme', resume: 'x' });
    const o = await db.outbox.where('[entite+entiteId]').between(['audit', ''], ['audit', '￿']).toArray();
    expect(o).toHaveLength(1);
    expect(o[0]).toMatchObject({ action: 'upsert', version: 1 });
    const a = await db.audit.toArray();
    expect(o[0]?.entiteId).toBe(a[0]?.id);
  });

  it('les sauvegardes n’incluent pas les tables de synchro', () => {
    expect(TABLES_SAUVEGARDEES).not.toContain('synchro');
    expect(TABLES_SAUVEGARDEES).not.toContain('revisionsSynchro');
  });
});
