/**
 * Passage entre la base locale et les paquets de synchronisation : identifiant et lecture d'un
 * enregistrement à envoyer, validation et application d'un enregistrement reçu, remplissage de
 * l'outbox pour un envoi complet.
 *
 * Une donnée reçue est validée par les schémas Zod existants puis écrite directement dans Dexie,
 * dans une transaction : jamais par les repositories (aucune entrée d'outbox, donc pas d'écho, et
 * aucun audit supplémentaire : celui de l'autre appareil arrive lui-même par la synchro).
 */
import { z } from 'zod';
import {
  appliquerParametresSynchronises,
  CHAMPS_PARAMETRES_SYNCHRONISES,
  extraireParametresSynchronises,
  type ParametresSynchronises,
} from '@/domaine/fusionSynchro';
import { fusionnerParametres } from '@/domaine/parametres';
import {
  schemaAuditEntree,
  schemaDepot,
  schemaImportLot,
  schemaJournee,
  schemaOperation,
  schemaParametres,
  schemaPieceJointe,
  schemaProfilImport,
  TAILLE_MAX_PIECE_JOINTE_OCTETS,
} from '@/domaine/schemas';
import { TABLE_DE_ENTITE, TABLES_SYNCHRO, type TableSynchro } from '@/domaine/synchro';
import type { AuditEntree, EntiteSynchro, OutboxSynchro } from '@/domaine/types';
import { db } from '../db';
import { ErreurMetier } from '../erreurs';
import { nombreMorceaux } from './pieces';

/** Donnée reçue illisible ou refusée par le schéma : l'enregistrement est ignoré et signalé. */
export class ErreurDonneeDistante extends ErreurMetier {
  constructor(message: string) {
    super('validation', message);
    this.name = 'ErreurDonneeDistante';
  }
}

/** Entité d'outbox de chaque table (inverse de `TABLE_DE_ENTITE`). */
export const ENTITE_DE_TABLE = Object.fromEntries(Object.entries(TABLE_DE_ENTITE).map(([entite, table]) => [table, entite])) as Record<
  TableSynchro,
  EntiteSynchro
>;

export function idEnregistrement(table: TableSynchro, valeur: Record<string, unknown>): string {
  if (table === 'parametres') return 'parametres';
  return String(table === 'journees' ? valeur.jour : valeur.id);
}

/**
 * État local d'un enregistrement, tel qu'il est envoyé : un justificatif sans son contenu (envoyé
 * à part) mais avec son nombre de morceaux ; les paramètres réduits au sous-ensemble synchronisé.
 */
export async function lireLocal(table: TableSynchro, id: string): Promise<Record<string, unknown> | undefined> {
  switch (table) {
    case 'parametres': {
      const p = await db.parametres.get('parametres');
      return p ? { ...extraireParametresSynchronises(fusionnerParametres(p)) } : undefined;
    }
    case 'piecesJointes': {
      const piece = await db.piecesJointes.get(id);
      if (!piece) return undefined;
      const { contenu, ...meta } = piece;
      return { ...meta, morceaux: nombreMorceaux(contenu.size) };
    }
    case 'operations':
    case 'depots':
    case 'journees':
    case 'importLots':
    case 'profilsImport':
    case 'audit':
      return db.table<Record<string, unknown>, string>(table).get(id);
  }
}

const champsParametresDistants = Object.fromEntries([...CHAMPS_PARAMETRES_SYNCHRONISES, 'modifieLe'].map((c) => [c, true])) as {
  [C in keyof ParametresSynchronises]: true;
};

/** Sous-ensemble synchronisé des paramètres : chaque champ présent et valide, plus `modifieLe`. */
const schemaParametresDistants = schemaParametres.pick(champsParametresDistants);

/** Métadonnées d'un justificatif reçu (son contenu arrive à part, en morceaux). */
const schemaMetaPiece = schemaPieceJointe.omit({ contenu: true }).extend({
  morceaux: z.int().min(1).max(nombreMorceaux(TAILLE_MAX_PIECE_JOINTE_OCTETS)),
});

const SCHEMAS_DISTANTS = {
  operations: schemaOperation,
  depots: schemaDepot,
  piecesJointes: schemaMetaPiece,
  journees: schemaJournee,
  importLots: schemaImportLot,
  profilsImport: schemaProfilImport,
  audit: schemaAuditEntree,
  parametres: schemaParametresDistants,
} satisfies Record<TableSynchro, z.ZodType>;

/** Valide un enregistrement reçu (schéma, adresse, morceaux) ; lève `ErreurDonneeDistante` sinon. */
export function validerDistant(table: TableSynchro, id: string, valeur: unknown): Record<string, unknown> {
  const resultat = SCHEMAS_DISTANTS[table].safeParse(valeur);
  if (!resultat.success) throw new ErreurDonneeDistante(`Enregistrement reçu invalide (${table}).`);
  const donnee = resultat.data as Record<string, unknown>;
  if (idEnregistrement(table, donnee) !== id) throw new ErreurDonneeDistante(`Enregistrement reçu mal adressé (${table}).`);
  if (table === 'piecesJointes' && donnee.morceaux !== nombreMorceaux(Number(donnee.tailleOctets))) {
    throw new ErreurDonneeDistante('Justificatif reçu incohérent (nombre de morceaux).');
  }
  return donnee;
}

/**
 * Applique localement un enregistrement reçu, sans outbox ni audit. `null` le supprime ; les
 * paramètres ne remplacent que le sous-ensemble synchronisé ; une entrée d'audit n'est ajoutée que
 * si elle est absente (jamais remplacée). Toute donnée refusée lève `ErreurDonneeDistante` AVANT
 * d'ouvrir la transaction : appelée dans une transaction englobante, elle ne l'interrompt donc pas.
 */
export async function appliquerDistant(table: TableSynchro, id: string, valeur: Record<string, unknown> | null, contenuPiece?: Blob): Promise<void> {
  if (valeur === null) {
    if (table === 'audit' || table === 'parametres') throw new ErreurDonneeDistante(`Suppression refusée (${table}).`);
    await db.transaction('rw', db.table(table), () => db.table(table).delete(id));
    return;
  }
  const donnee = validerDistant(table, id, valeur);
  switch (table) {
    case 'audit':
      await db.transaction('rw', db.audit, async () => {
        if (!(await db.audit.get(id))) await db.audit.add(donnee as unknown as AuditEntree);
      });
      return;
    case 'parametres':
      await db.transaction('rw', db.parametres, async () => {
        const local = fusionnerParametres(await db.parametres.get('parametres'));
        await db.parametres.put(appliquerParametresSynchronises(local, donnee as unknown as ParametresSynchronises));
      });
      return;
    case 'piecesJointes': {
      const { morceaux: _morceaux, ...meta } = donnee;
      if (!contenuPiece || contenuPiece.size !== meta.tailleOctets) throw new ErreurDonneeDistante('Contenu du justificatif reçu absent ou incomplet.');
      const typeMime = String(meta.typeMime);
      const contenu = contenuPiece.type === typeMime ? contenuPiece : new Blob([contenuPiece], { type: typeMime });
      const piece = schemaPieceJointe.safeParse({ ...meta, contenu });
      if (!piece.success) throw new ErreurDonneeDistante('Justificatif reçu invalide.');
      await db.transaction('rw', db.piecesJointes, () => db.piecesJointes.put(piece.data));
      return;
    }
    case 'operations':
    case 'depots':
    case 'journees':
    case 'importLots':
    case 'profilsImport':
      await db.transaction('rw', db.table(table), () => db.table(table).put(donnee));
      return;
  }
}

async function remplirOutbox(tables: readonly TableSynchro[]): Promise<void> {
  const horodatage = new Date().toISOString();
  await db.transaction('rw', [db.outbox, ...tables.map((t) => db.table(t))], async () => {
    for (const table of tables) {
      const cles = await db.table<unknown, string>(table).toCollection().primaryKeys();
      const entrees: OutboxSynchro[] = cles.map((cle) => ({
        entite: ENTITE_DE_TABLE[table],
        entiteId: cle,
        action: 'upsert',
        horodatage,
        version: 1,
      }));
      await db.outbox.bulkAdd(entrees);
    }
  });
}

/** Envoi complet (premier appareil, fusion, restauration) : une entrée par enregistrement de chaque table synchronisée. */
export function remplirOutboxComplete(): Promise<void> {
  return remplirOutbox(TABLES_SYNCHRO);
}

/** Une entrée d'outbox par entrée du journal d'audit local. */
export function remplirOutboxAudit(): Promise<void> {
  return remplirOutbox(['audit']);
}
