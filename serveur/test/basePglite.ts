// Base Postgres en mémoire (PGlite) pour les tests : même interface que Neon.
import { PGlite } from '@electric-sql/pglite';
import { normaliserLigne, type Base, type Requeteur } from '../base';
import { migrer } from '../migrations';

type Executeur = Pick<PGlite, 'query'>;

function requeteur(exec: Executeur): Requeteur {
  return {
    async requete<T extends Record<string, unknown>>(texte: string, parametres: readonly unknown[] = []): Promise<T[]> {
      const res = await exec.query<T>(texte, [...parametres]);
      return res.rows.map(normaliserLigne);
    },
  };
}

export async function creerBasePglite(): Promise<Base> {
  const db = new PGlite();
  await db.waitReady;
  const base: Base = {
    ...requeteur(db),
    transaction: (fn) => db.transaction((t) => fn(requeteur(t))),
    fermer: () => db.close(),
  };
  await migrer(base);
  return base;
}
