/**
 * Lots d'import CSV : persistance de base. Le moteur d'import (lecture, profils, règles,
 * doublons) vit dans `src/import-csv/` et s'appuie sur ces fonctions.
 *
 * Cycle de vie (D-09) : `creerOperationsEnLot` (brouillon) → `validerLot` ou `annulerLot`.
 * Une entrée d'audit par action sur le lot (pas une par ligne : chaque opération porte `importId`).
 */
import { formaterJour } from '@/domaine/dates';
import { schemaImportLot, schemaRapportImport, type SaisieOperation } from '@/domaine/schemas';
import type { ImportLot, Operation, RapportImport } from '@/domaine/types';
import { contexteEcriture, ecrireAudit, ecrireOutbox, genererId, TABLES_TRACE, validerOuLever } from './commun';
import { db } from './db';
import { ErreurEtatInvalide, ErreurIntrouvable } from './erreurs';
import { verifierJoursModifiables } from './journees';
import { construireOperation } from './operations';

export interface DescriptionLotImport {
  nomFichier: string;
  tailleOctets: number;
  /** SHA-256 hexadécimal du fichier. */
  empreinteFichier: string;
  profilId: string | null;
  rapport: RapportImport;
}

export interface ResultatLot {
  lot: ImportLot;
  /** Nombre d'opérations modifiées par l'action. */
  nombreOperations: number;
}

const tables = () => [db.importLots, db.operations, db.journees, ...TABLES_TRACE()];

function bornes(operations: readonly Operation[]): string {
  if (operations.length === 0) return 'aucune opération';
  const jours = operations.map((o) => o.jour).sort();
  const premier = formaterJour(jours[0]!);
  const dernier = formaterJour(jours.at(-1)!);
  return premier === dernier ? `le ${premier}` : `du ${premier} au ${dernier}`;
}

/**
 * Crée un lot en brouillon et toutes ses opérations (statut forcé à `brouillon`, `importId`
 * renseigné) dans UNE transaction. Échoue entièrement si un jour concerné est clôturé.
 */
export async function creerOperationsEnLot(
  description: DescriptionLotImport,
  saisies: readonly SaisieOperation[],
): Promise<{ lot: ImportLot; operations: Operation[] }> {
  const rapport = validerOuLever(schemaRapportImport, description.rapport);
  return db.transaction('rw', tables(), async () => {
    const ctx = await contexteEcriture();
    const lot = validerOuLever(schemaImportLot, {
      id: genererId(),
      nomFichier: description.nomFichier,
      tailleOctets: description.tailleOctets,
      empreinteFichier: description.empreinteFichier,
      profilId: description.profilId,
      importeLe: ctx.maintenant,
      poste: ctx.poste,
      statut: 'brouillon',
      rapport,
      modifieLe: ctx.maintenant,
      version: 1,
    });
    const operations = saisies.map((s) => construireOperation({ ...s, statut: 'brouillon', importId: lot.id }, ctx));
    await verifierJoursModifiables(operations.map((o) => o.jour));
    await db.importLots.add(lot);
    await db.operations.bulkAdd(operations);
    await ecrireAudit(ctx, {
      action: 'import',
      entite: 'import',
      entiteId: lot.id,
      resume: `Import de « ${lot.nomFichier} » : ${operations.length} opération${operations.length > 1 ? 's' : ''} en brouillon (${bornes(operations)})`,
      apres: { ...lot, rapport: { ...lot.rapport, lignes: `${lot.rapport.lignes.length} lignes` } },
    });
    await ecrireOutbox(ctx, 'import', lot.id, 'upsert', lot.version);
    for (const op of operations) await ecrireOutbox(ctx, 'operation', op.id, 'upsert', op.version);
    return { lot, operations };
  });
}

async function chargerLot(id: string): Promise<ImportLot> {
  const lot = await db.importLots.get(id);
  if (!lot) throw new ErreurIntrouvable('Lot d’import', id);
  return lot;
}

/** Valide définitivement un lot : ses brouillons non supprimés passent en `validee`. */
export async function validerLot(lotId: string): Promise<ResultatLot> {
  return db.transaction('rw', tables(), async () => {
    const ctx = await contexteEcriture();
    const lot = await chargerLot(lotId);
    if (lot.statut !== 'brouillon') throw new ErreurEtatInvalide('Seul un lot en brouillon peut être validé.');
    const aValider = await db.operations
      .where('importId')
      .equals(lotId)
      .filter((o) => o.statut === 'brouillon' && o.supprimeLe === null)
      .toArray();
    await verifierJoursModifiables(aValider.map((o) => o.jour));
    const misesAJour = aValider.map((o) => ({ ...o, statut: 'validee' as const, modifieLe: ctx.maintenant, modifiePar: ctx.poste, version: o.version + 1 }));
    await db.operations.bulkPut(misesAJour);
    const lotValide: ImportLot = { ...lot, statut: 'valide', modifieLe: ctx.maintenant, version: lot.version + 1 };
    await db.importLots.put(lotValide);
    await ecrireAudit(ctx, {
      action: 'validation_import',
      entite: 'import',
      entiteId: lotId,
      resume: `Validation de l’import « ${lot.nomFichier} » : ${misesAJour.length} opération${misesAJour.length > 1 ? 's' : ''} validée${misesAJour.length > 1 ? 's' : ''}`,
      avant: { statut: lot.statut },
      apres: { statut: lotValide.statut, operations: misesAJour.map((o) => o.id) },
    });
    await ecrireOutbox(ctx, 'import', lotId, 'upsert', lotValide.version);
    for (const op of misesAJour) await ecrireOutbox(ctx, 'operation', op.id, 'upsert', op.version);
    return { lot: lotValide, nombreOperations: misesAJour.length };
  });
}

/**
 * Annule complètement un lot (brouillon ou validé) : toutes ses opérations non supprimées partent
 * à la corbeille. Échoue si l'une d'elles est datée d'une journée clôturée.
 */
export async function annulerLot(lotId: string, motif?: string): Promise<ResultatLot> {
  return db.transaction('rw', tables(), async () => {
    const ctx = await contexteEcriture();
    const lot = await chargerLot(lotId);
    if (lot.statut === 'annule') throw new ErreurEtatInvalide('Ce lot est déjà annulé.');
    const aSupprimer = await db.operations
      .where('importId')
      .equals(lotId)
      .filter((o) => o.supprimeLe === null)
      .toArray();
    await verifierJoursModifiables(aSupprimer.map((o) => o.jour));
    const misesAJour = aSupprimer.map((o) => ({
      ...o,
      supprimeLe: ctx.maintenant,
      supprimePar: ctx.poste,
      modifieLe: ctx.maintenant,
      modifiePar: ctx.poste,
      version: o.version + 1,
    }));
    await db.operations.bulkPut(misesAJour);
    const lotAnnule: ImportLot = { ...lot, statut: 'annule', modifieLe: ctx.maintenant, version: lot.version + 1 };
    await db.importLots.put(lotAnnule);
    const texteMotif = motif?.trim();
    await ecrireAudit(ctx, {
      action: 'annulation_import',
      entite: 'import',
      entiteId: lotId,
      resume: `Annulation de l’import « ${lot.nomFichier} » : ${misesAJour.length} opération${misesAJour.length > 1 ? 's' : ''} mise${misesAJour.length > 1 ? 's' : ''} à la corbeille${texteMotif ? ` — motif : ${texteMotif}` : ''}`,
      avant: { statut: lot.statut },
      apres: { statut: lotAnnule.statut, operations: misesAJour.map((o) => o.id) },
    });
    await ecrireOutbox(ctx, 'import', lotId, 'upsert', lotAnnule.version);
    for (const op of misesAJour) await ecrireOutbox(ctx, 'operation', op.id, 'upsert', op.version);
    return { lot: lotAnnule, nombreOperations: misesAJour.length };
  });
}

export async function obtenirLot(id: string): Promise<ImportLot | undefined> {
  return db.importLots.get(id);
}

/** Lots du plus récent au plus ancien. */
export async function listerLots(): Promise<ImportLot[]> {
  return db.importLots.orderBy('importeLe').reverse().toArray();
}

/** Lots déjà importés depuis le même fichier (détection de réimport). */
export async function trouverLotsParEmpreinte(empreinteFichier: string): Promise<ImportLot[]> {
  return db.importLots.where('empreinteFichier').equals(empreinteFichier).toArray();
}
