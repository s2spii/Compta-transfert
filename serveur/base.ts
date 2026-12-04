// Accès Postgres (Neon) : deux méthodes, `requete` et `transaction`.
import { Pool } from '@neondatabase/serverless';

export interface Requeteur {
  requete<T extends Record<string, unknown>>(texte: string, parametres?: readonly unknown[]): Promise<T[]>;
}

export interface Base extends Requeteur {
  transaction<T>(fn: (tx: Requeteur) => Promise<T>): Promise<T>;
  fermer(): Promise<void>;
}

/** `bytea` arrive en `Buffer` (pg) ou `Uint8Array` : on normalise en `Uint8Array` pur. */
export function normaliserLigne<T extends Record<string, unknown>>(ligne: T): T {
  const sortie: Record<string, unknown> = {};
  for (const [cle, valeur] of Object.entries(ligne)) {
    sortie[cle] = valeur instanceof Uint8Array ? new Uint8Array(valeur) : valeur;
  }
  return sortie as T;
}

export function creerBaseNeon(url: string): Base {
  const pool = new Pool({ connectionString: url });
  const requete = async <T extends Record<string, unknown>>(texte: string, parametres: readonly unknown[] = []): Promise<T[]> => {
    const res = await pool.query(texte, [...parametres]);
    return (res.rows as T[]).map(normaliserLigne);
  };
  return {
    requete,
    async transaction<T>(fn: (tx: Requeteur) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const tx: Requeteur = {
          async requete<U extends Record<string, unknown>>(texte: string, parametres: readonly unknown[] = []): Promise<U[]> {
            const res = await client.query(texte, [...parametres]);
            return (res.rows as U[]).map(normaliserLigne);
          },
        };
        const resultat = await fn(tx);
        await client.query('COMMIT');
        return resultat;
      } catch (e) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // La connexion est peut-être déjà rompue : l'erreur d'origine prime.
        }
        throw e;
      } finally {
        client.release();
      }
    },
    async fermer() {
      await pool.end();
    },
  };
}
