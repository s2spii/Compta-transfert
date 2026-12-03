// Migrations du schéma : tableau ordonné, appliquées une fois, sous verrou consultatif.
import type { Base } from './base';

export const MIGRATIONS: readonly string[] = [
  `CREATE TABLE compte (id smallint PRIMARY KEY CHECK (id = 1), sel text NOT NULL, iterations int NOT NULL,
  hachage_connexion text NOT NULL, cle_donnees_emballee text NOT NULL, hachage_secours text NOT NULL,
  generation int NOT NULL DEFAULT 1, cree_le timestamptz NOT NULL DEFAULT now());
CREATE TABLE sessions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), hachage_jeton text UNIQUE NOT NULL,
  nom_appareil text NOT NULL, cree_le timestamptz NOT NULL DEFAULT now(), vu_le timestamptz NOT NULL DEFAULT now(),
  expire_le timestamptz NOT NULL);
CREATE SEQUENCE revisions;
CREATE TABLE enregistrements (tbl text NOT NULL, id text NOT NULL, rev bigint NOT NULL, supprime boolean NOT NULL,
  contenu text NOT NULL, maj_le timestamptz NOT NULL DEFAULT now(), session_id uuid, PRIMARY KEY (tbl, id));
CREATE INDEX enregistrements_rev ON enregistrements (rev);
CREATE TABLE morceaux_pieces (piece_id text NOT NULL, indice int NOT NULL, contenu bytea NOT NULL, PRIMARY KEY (piece_id, indice));
CREATE TABLE tentatives (cle text PRIMARY KEY, echecs int NOT NULL DEFAULT 0, bloque_jusqu timestamptz);`,
  // Migration 2 : identifiant de la dernière restauration (propagation idempotente).
  'ALTER TABLE compte ADD COLUMN derniere_restauration text',
];

export async function migrer(base: Base): Promise<void> {
  await base.transaction(async (tx) => {
    await tx.requete('SELECT pg_advisory_xact_lock(7243001)');
    await tx.requete('CREATE TABLE IF NOT EXISTS schema_migrations (version int PRIMARY KEY)');
    const lignes = await tx.requete<{ version: number }>('SELECT version FROM schema_migrations');
    const appliquees = new Set(lignes.map((l) => l.version));
    for (const [i, sql] of MIGRATIONS.entries()) {
      const version = i + 1;
      if (appliquees.has(version)) continue;
      // Chaque instruction séparément : le protocole étendu n'accepte qu'une commande.
      for (const instruction of sql.split(';').map((s) => s.trim()).filter(Boolean)) {
        await tx.requete(instruction);
      }
      await tx.requete('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
    }
  });
}

let promesseMigration: Promise<void> | null = null;

/** Migre au plus une fois par processus ; une nouvelle tentative est permise après un échec. */
export function migrerUneFois(base: Base): Promise<void> {
  promesseMigration ??= migrer(base).catch((e: unknown) => {
    promesseMigration = null;
    throw e;
  });
  return promesseMigration;
}
