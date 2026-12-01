/**
 * Lots d'import CSV : persistance de base. Le moteur d'import (lecture, profils, règles,
 * doublons) vit dans `src/import-csv/` et s'appuie sur ces fonctions.
 *
 * Cycle de vie (D-09) : `creerOperationsEnLot` (brouillon) → `validerLot` ou `annulerLot`.
 * Une entrée d'audit par action sur le lot (pas une par ligne : chaque opération porte `importId`).
 *
 * Doublons (D-17, revue #1) : une opération importée comme doublon probable porte une marque
 * persistante (`doublonPotentielDe`). `validerLot` ne valide JAMAIS en masse une opération marquée,
 * et relance la détection contre les opérations validées au moment de la validation : ce qui reste
 * suspect reste en brouillon, à valider une par une (ou nommément, via `validerAussi`).
 */
import { decalerJour, formaterDateHeure, formaterJour } from '@/domaine/dates';
import { detecterDoublons } from '@/domaine/doublons';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_TYPE } from '@/domaine/operateurs';
import { schemaImportLot, schemaOperation, schemaRapportImport, type SaisieOperation } from '@/domaine/schemas';
import type { ImportLot, Operation, Parametres, RapportImport } from '@/domaine/types';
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

/** Saisie d'une ligne importée, avec son éventuel doublon probable (D-17). */
export type SaisieOperationImportee = SaisieOperation & {
  /** Doublon probable : opération déjà enregistrée, ou autre ligne (`ligneImport`) du même lot. */
  doublonPotentiel?: { operationId: string } | { ligne: number } | undefined;
};

/** Opération d'un lot qui ne sera pas validée en masse, et pourquoi. */
export interface OperationEnAttente {
  operation: Operation;
  /** Opérations (validées, ou du lot) dont elle est peut-être le doublon. */
  doublons: Operation[];
  /** Phrase lisible : « Doublon possible de : 29/11/2026 11:00, envoi de 50,00 € (validée) ». */
  motif: string;
}

/** Ce que ferait `validerLot` maintenant (aucune écriture). */
export interface ApercuValidationLot {
  aValider: Operation[];
  enAttente: OperationEnAttente[];
}

export interface ResultatValidationLot extends ResultatLot {
  /** Opérations laissées en brouillon (doublons possibles), à valider une par une. */
  enBrouillon: OperationEnAttente[];
}

export interface OptionsValidationLot {
  /**
   * Doublons possibles que l'utilisateur accepte de valider quand même, nommément :
   * id de l'opération → ids des doublons qui lui ont été présentés. Si un AUTRE doublon est apparu
   * depuis, l'opération reste en brouillon.
   */
  validerAussi?: Readonly<Record<string, readonly string[]>>;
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
  saisies: readonly SaisieOperationImportee[],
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
    const construites = saisies.map(({ doublonPotentiel: _d, ...s }) => construireOperation({ ...s, statut: 'brouillon', importId: lot.id }, ctx));
    const operations = marquerDoublons(construites, saisies);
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

/** Pose la marque `doublonPotentielDe` (référence à une ligne du lot résolue en identifiant). */
function marquerDoublons(operations: readonly Operation[], saisies: readonly SaisieOperationImportee[]): Operation[] {
  const parLigne = new Map<number, string>();
  for (const op of operations) if (op.ligneImport !== undefined) parLigne.set(op.ligneImport, op.id);
  return operations.map((op, i) => {
    const doublon = saisies[i]?.doublonPotentiel;
    if (!doublon) return op;
    if ('operationId' in doublon) return validerOuLever(schemaOperation, { ...op, doublonPotentielDe: doublon.operationId });
    const cible = parLigne.get(doublon.ligne);
    if (cible === undefined) throw new ErreurEtatInvalide(`Ligne ${doublon.ligne} introuvable dans le lot : doublon impossible à marquer.`);
    return validerOuLever(schemaOperation, { ...op, doublonPotentielDe: cible });
  });
}

function decrireDoublon(op: Operation, lotId: string): string {
  const etat =
    op.importId === lotId && op.ligneImport !== undefined
      ? `ligne ${op.ligneImport} du même import`
      : op.statut === 'validee'
        ? 'validée'
        : 'brouillon';
  return `${formaterDateHeure(op.dateHeure)}, ${LIBELLES_TYPE[op.type].toLowerCase()} de ${formaterMontant(op.montantCentimes, op.devise)} (${etat})`;
}

/** Opérations validées indexées par référence et par opérateur/type/montant (lots de 10 000 lignes). */
class IndexValidees {
  private readonly parId = new Map<string, Operation>();
  private readonly parCle = new Map<string, Operation[]>();

  private static cles(o: Pick<Operation, 'operateur' | 'type' | 'montantCentimes' | 'refNormalisee'>): string[] {
    const cles = [`m|${o.operateur}|${o.type}|${o.montantCentimes}`];
    if (o.refNormalisee !== '') cles.push(`r|${o.operateur}|${o.refNormalisee}`);
    return cles;
  }

  ajouter(o: Operation): void {
    if (this.parId.has(o.id)) return;
    this.parId.set(o.id, o);
    for (const cle of IndexValidees.cles(o)) {
      const liste = this.parCle.get(cle);
      if (liste) liste.push(o);
      else this.parCle.set(cle, [o]);
    }
  }

  get(id: string): Operation | undefined {
    return this.parId.get(id);
  }

  candidats(o: Operation): Operation[] {
    return [...new Set(IndexValidees.cles(o).flatMap((cle) => this.parCle.get(cle) ?? []))];
  }
}

interface PlanValidation extends ApercuValidationLot {
  /** Opérations en attente à marquer (pas encore de marque, ou marque caduque). */
  aMarquer: Operation[];
}

/**
 * Décide, sans écrire, quelles opérations brouillon du lot valider (D-17) :
 * - opération marquée dont le doublon existe toujours (ni supprimé ni annulé) ⇒ en attente ;
 * - doublon (fort ou probable) d'une opération VALIDÉE — y compris celles validées juste avant
 *   dans ce même passage — ⇒ en attente ;
 * - sauf si l'utilisateur l'a acceptée nommément et qu'aucun autre doublon n'est apparu.
 */
async function planifierValidation(lotId: string, parametres: Pick<Parametres, 'fenetreDoublonMinutes'>, options: OptionsValidationLot): Promise<PlanValidation> {
  const brouillons = (
    await db.operations
      .where('importId')
      .equals(lotId)
      .filter((o) => o.statut === 'brouillon' && o.supprimeLe === null)
      .toArray()
  ).sort((a, b) => (a.ligneImport ?? 0) - (b.ligneImport ?? 0) || a.dateHeure.localeCompare(b.dateHeure) || a.id.localeCompare(b.id));
  if (brouillons.length === 0) return { aValider: [], enAttente: [], aMarquer: [] };

  // Opérations validées susceptibles d'être des doublons : jours voisins (fenêtre ≤ 24 h) et mêmes références.
  const jours = brouillons.map((o) => o.jour).sort();
  const debut = decalerJour(jours[0]!, -1);
  const fin = decalerJour(jours.at(-1)!, 1);
  const voisines = await db.operations.where('[statut+jour]').between(['validee', debut], ['validee', fin], true, true).toArray();
  const references = brouillons.filter((o) => o.refNormalisee !== '').map((o) => [o.operateur, o.refNormalisee]);
  const memesReferences = references.length > 0 ? await db.operations.where('[operateur+refNormalisee]').anyOf(references).toArray() : [];
  const marques = [...new Set(brouillons.flatMap((o) => (o.doublonPotentielDe ? [o.doublonPotentielDe] : [])))];
  const ciblesMarques = new Map((await db.operations.bulkGet(marques)).flatMap((o) => (o ? [[o.id, o] as const] : [])));

  const validees = new IndexValidees();
  for (const o of [...voisines, ...memesReferences]) if (o.statut === 'validee' && o.supprimeLe === null) validees.ajouter(o);

  const plan: PlanValidation = { aValider: [], enAttente: [], aMarquer: [] };
  for (const op of brouillons) {
    const trouves = detecterDoublons(op, validees.candidats(op), parametres);
    const concernes = new Map<string, Operation>();
    for (const d of [...trouves.forts, ...trouves.probables]) concernes.set(d.id, d);
    const cible = op.doublonPotentielDe ? (validees.get(op.doublonPotentielDe) ?? ciblesMarques.get(op.doublonPotentielDe)) : undefined;
    const marqueValable = cible !== undefined && cible.supprimeLe === null && cible.statut !== 'annulee';
    if (marqueValable) concernes.set(cible.id, cible);

    const accepte = options.validerAussi?.[op.id];
    if (concernes.size === 0 || (accepte !== undefined && [...concernes.keys()].every((id) => accepte.includes(id)))) {
      plan.aValider.push(op);
      validees.ajouter(op);
      continue;
    }
    const doublons = [...concernes.values()].sort((a, b) => a.dateHeure.localeCompare(b.dateHeure));
    plan.enAttente.push({ operation: op, doublons, motif: `Doublon possible de : ${doublons.map((d) => decrireDoublon(d, lotId)).join(' ; ')}` });
    if (!marqueValable) plan.aMarquer.push({ ...op, doublonPotentielDe: doublons[0]!.id });
  }
  return plan;
}

/** Ce que ferait la validation du lot maintenant : opérations validées et opérations laissées en brouillon. */
export async function apercuValidationLot(lotId: string, options: OptionsValidationLot = {}): Promise<ApercuValidationLot> {
  return db.transaction('r', [db.importLots, db.operations, db.parametres], async () => {
    await chargerLot(lotId);
    const { parametres } = await contexteEcriture();
    const { aValider, enAttente } = await planifierValidation(lotId, parametres, options);
    return { aValider, enAttente };
  });
}

async function chargerLot(id: string): Promise<ImportLot> {
  const lot = await db.importLots.get(id);
  if (!lot) throw new ErreurIntrouvable('Lot d’import', id);
  return lot;
}

/**
 * Valide définitivement un lot : ses brouillons non supprimés passent en `validee`, SAUF les doublons
 * possibles (marqués à l'import, ou repérés maintenant contre les opérations validées), qui restent
 * en brouillon et sont marqués (D-17). Le lot passe en `valide` dans tous les cas.
 */
export async function validerLot(lotId: string, options: OptionsValidationLot = {}): Promise<ResultatValidationLot> {
  return db.transaction('rw', tables(), async () => {
    const ctx = await contexteEcriture();
    const lot = await chargerLot(lotId);
    if (lot.statut !== 'brouillon') throw new ErreurEtatInvalide('Seul un lot en brouillon peut être validé.');
    const plan = await planifierValidation(lotId, ctx.parametres, options);
    await verifierJoursModifiables([...plan.aValider, ...plan.aMarquer].map((o) => o.jour));
    const trace = (o: Operation) => ({ ...o, modifieLe: ctx.maintenant, modifiePar: ctx.poste, version: o.version + 1 });
    const misesAJour = plan.aValider.map((o) => trace({ ...o, statut: 'validee' }));
    const marquees = plan.aMarquer.map((o) => validerOuLever(schemaOperation, trace(o)));
    await db.operations.bulkPut([...misesAJour, ...marquees]);
    const lotValide: ImportLot = { ...lot, statut: 'valide', modifieLe: ctx.maintenant, version: lot.version + 1 };
    await db.importLots.put(lotValide);
    const n = misesAJour.length;
    const restees = plan.enAttente.length;
    await ecrireAudit(ctx, {
      action: 'validation_import',
      entite: 'import',
      entiteId: lotId,
      resume:
        `Validation de l’import « ${lot.nomFichier} » : ${n} opération${n > 1 ? 's' : ''} validée${n > 1 ? 's' : ''}` +
        (restees > 0 ? `, ${restees} laissée${restees > 1 ? 's' : ''} en brouillon (doublon${restees > 1 ? 's' : ''} possible${restees > 1 ? 's' : ''})` : ''),
      avant: { statut: lot.statut },
      apres: {
        statut: lotValide.statut,
        operations: misesAJour.map((o) => o.id),
        enBrouillon: plan.enAttente.map((e) => ({ id: e.operation.id, doublonsDe: e.doublons.map((d) => d.id) })),
      },
    });
    await ecrireOutbox(ctx, 'import', lotId, 'upsert', lotValide.version);
    for (const op of [...misesAJour, ...marquees]) await ecrireOutbox(ctx, 'operation', op.id, 'upsert', op.version);
    const marqueesParId = new Map(marquees.map((o) => [o.id, o]));
    const enBrouillon = plan.enAttente.map((e) => ({ ...e, operation: marqueesParId.get(e.operation.id) ?? e.operation }));
    return { lot: lotValide, nombreOperations: n, enBrouillon };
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
