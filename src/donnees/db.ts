/**
 * Base IndexedDB (Dexie 4). Seul module qui instancie Dexie.
 *
 * Évolution du schéma : ajouter `db.version(2).stores({...}).upgrade(...)` sans jamais modifier
 * une version publiée. Les index listés ci-dessous sont les seuls champs interrogeables par
 * `where()` ; les autres filtres se font en mémoire.
 */
import Dexie, { type EntityTable } from 'dexie';
import type { EtatSynchroLocal, CleDonneesLocale, RevisionSynchro } from './synchro/types';
import type {
  AuditEntree,
  Depot,
  ImportLot,
  Instantane,
  Journee,
  Operation,
  OutboxSynchro,
  Parametres,
  PieceJointe,
  ProfilImport,
} from '@/domaine/types';

export const NOM_BASE = 'compta-transfert';

export type BaseComptaTransfert = Dexie & {
  operations: EntityTable<Operation, 'id'>;
  depots: EntityTable<Depot, 'id'>;
  piecesJointes: EntityTable<PieceJointe, 'id'>;
  journees: EntityTable<Journee, 'jour'>;
  importLots: EntityTable<ImportLot, 'id'>;
  profilsImport: EntityTable<ProfilImport, 'id'>;
  audit: EntityTable<AuditEntree, 'id'>;
  outbox: EntityTable<OutboxSynchro, 'id'>;
  parametres: EntityTable<Parametres, 'cle'>;
  instantanes: EntityTable<Instantane, 'id'>;
  synchro: EntityTable<EtatSynchroLocal | CleDonneesLocale, 'cle'>;
  revisionsSynchro: EntityTable<RevisionSynchro, 'cle'>;
};

/** Schéma v1. Syntaxe Dexie : clé primaire en premier, `++` auto-incrément, `[a+b]` index composé. */
export const SCHEMA_V1 = {
  operations:
    'id, jour, dateHeure, operateur, type, statut, importId, empreinte, mtcn, reference, refNormalisee, supprimeLe, modifieLe, [jour+dateHeure], [operateur+refNormalisee], [operateur+dateHeure], [statut+jour]',
  depots: 'id, jour, dateHeure, statut, supprimeLe, pieceJointeId, [jour+dateHeure]',
  piecesJointes: 'id, creeLe',
  journees: 'jour, statut',
  importLots: 'id, importeLe, statut, empreinteFichier, profilId',
  profilsImport: 'id, nom',
  audit: 'id, horodatage, action, entite, entiteId, [entite+entiteId]',
  outbox: '++id, horodatage, [entite+entiteId]',
  parametres: 'cle',
  instantanes: 'id, creeLe, jour',
} as const;

/** Schéma v2 : état local de synchronisation (jamais sauvegardé ni synchronisé). */
export const SCHEMA_V2 = { ...SCHEMA_V1, synchro: 'cle', revisionsSynchro: 'cle' } as const;

export function creerBase(nom: string = NOM_BASE): BaseComptaTransfert {
  const base = new Dexie(nom) as BaseComptaTransfert;
  base.version(1).stores(SCHEMA_V1);
  base.version(2).stores(SCHEMA_V2);
  return base;
}

/** Instance unique de l'application. */
export const db: BaseComptaTransfert = creerBase();

/** Liste des tables (sauvegarde / restauration / remise à zéro). */
export const TABLES = [
  'operations',
  'depots',
  'piecesJointes',
  'journees',
  'importLots',
  'profilsImport',
  'audit',
  'outbox',
  'parametres',
  'instantanes',
  'synchro',
  'revisionsSynchro',
] as const satisfies readonly (keyof typeof SCHEMA_V2)[];
export type NomTable = (typeof TABLES)[number];

/** Vide toutes les tables (tests, restauration complète). */
export async function viderBase(): Promise<void> {
  await db.transaction('rw', TABLES.map((t) => db.table(t)), async () => {
    await Promise.all(TABLES.map((t) => db.table(t).clear()));
  });
}
