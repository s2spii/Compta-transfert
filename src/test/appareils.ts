/**
 * Plusieurs « appareils » simulés sur l'unique base Dexie (tests de synchronisation). `activer(nom)`
 * garde en mémoire toutes les tables de l'appareil courant (état de synchro et Blobs compris), puis
 * recharge celles de l'appareil demandé (base vide s'il est nouveau). Réservé aux tests.
 */
import { db, TABLES } from '@/donnees/db';
import { viderCacheCle } from '@/donnees/synchro/etat';

export interface Appareils {
  activer(nom: string): Promise<void>;
}

export function creerAppareils(): Appareils {
  const memoires = new Map<string, Map<string, unknown[]>>();
  let courant: string | null = null;
  return {
    async activer(nom) {
      if (nom === courant) return;
      const tables = TABLES.map((t) => db.table(t));
      await db.transaction('rw', tables, async () => {
        if (courant !== null) {
          const contenu = new Map<string, unknown[]>();
          for (const t of TABLES) contenu.set(t, await db.table(t).toArray());
          memoires.set(courant, contenu);
        }
        for (const t of TABLES) await db.table(t).clear();
        for (const [t, lignes] of memoires.get(nom) ?? []) await db.table(t).bulkAdd(lignes);
      });
      // La clé de données importée est gardée en mémoire par `etat.ts` : elle appartient à l'appareil quitté.
      viderCacheCle();
      courant = nom;
    },
  };
}
