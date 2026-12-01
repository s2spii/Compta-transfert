/**
 * Repository des opérations.
 *
 * Chaque écriture = UNE transaction Dexie : opération + entrée d'audit + entrée outbox ;
 * `version` incrémentée, `modifieLe` / `modifiePar` mis à jour, poste lu dans les paramètres.
 * Toute écriture datée d'un jour clôturé lève `ErreurJourneeCloturee` (ancien ET nouveau jour).
 */
import { formaterDateHeure, jourLocal, normaliserDateHeure, type Jour } from '@/domaine/dates';
import { detecterDoublons, empreinteOperation, normaliserReference, referenceDoublon, type ResultatDoublons } from '@/domaine/doublons';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR, LIBELLES_TYPE } from '@/domaine/operateurs';
import { schemaOperation, schemaSaisieOperation, type SaisieOperation } from '@/domaine/schemas';
import { nettoyerTexte, normaliserTexteRecherche } from '@/domaine/texte';
import type { ActionAudit, Operateur, Operation, Parametres, StatutOperation, TypeOperation } from '@/domaine/types';
import {
  contexteEcriture,
  ecrireAudit,
  ecrireOutbox,
  genererId,
  sansIndefinis,
  TABLES_TRACE,
  validerOuLever,
  type ContexteEcriture,
} from './commun';
import { db } from './db';
import { ErreurConflitVersion, ErreurEtatInvalide, ErreurIntrouvable, ErreurValidation } from './erreurs';
import { verifierJoursModifiables } from './journees';
import { LIMITE_PAR_DEFAUT, type PageResultat, type Pagination } from './pagination';
import { lireParametres } from './parametres';

/** Champs modifiables d'une opération existante (le statut passe par valider/annuler/supprimer). */
export type ModificationsOperation = Partial<Omit<SaisieOperation, 'statut' | 'importId' | 'ligneImport'>>;

export interface OptionsEcriture {
  /** Si fourni, refuse l'écriture quand la version stockée diffère (édition concurrente). */
  versionAttendue?: number;
}

/** Longueur minimale du motif d'annulation. */
export const LONGUEUR_MIN_MOTIF = 3;

const tablesEcriture = () => [db.operations, db.journees, ...TABLES_TRACE()];

/** Bornes textuelles des index `[jour+dateHeure]` (tous les champs sont des chaînes). */
const MIN = '';
const MAX = '\uffff';

function intervalleJours(debut: Jour | undefined, fin: Jour | undefined): [[string, string], [string, string]] {
  return [
    [debut ?? MIN, MIN],
    [fin ?? MAX, MAX],
  ];
}

/** Description lisible pour l'audit : « Western Union, envoi de 150,00 € (30/11/2026 11:00) ». */
export function decrireOperation(op: Pick<Operation, 'operateur' | 'type' | 'montantCentimes' | 'devise' | 'dateHeure'>): string {
  return `${LIBELLES_OPERATEUR[op.operateur]}, ${LIBELLES_TYPE[op.type].toLowerCase()} de ${formaterMontant(op.montantCentimes, op.devise)} (${formaterDateHeure(op.dateHeure)})`;
}

/** Calcule les champs dérivés (`jour`, `refNormalisee`, `empreinte`) et retire les champs vides. */
function deriver(op: Operation): Operation {
  const dateHeure = normaliserDateHeure(op.dateHeure);
  const base: Operation = {
    ...op,
    dateHeure,
    jour: jourLocal(dateHeure),
    reference: nettoyerTexte(op.reference),
    mtcn: nettoyerTexte(op.mtcn),
    client: nettoyerTexte(op.client),
    commentaire: nettoyerTexte(op.commentaire),
    motifAnnulation: nettoyerTexte(op.motifAnnulation),
  };
  base.refNormalisee = referenceDoublon(base);
  base.empreinte = empreinteOperation(base);
  return sansIndefinis(base);
}

/** Construit une opération complète à partir d'une saisie validée. */
export function construireOperation(saisie: SaisieOperation, ctx: Pick<ContexteEcriture, 'poste' | 'maintenant'> & { parametres: Pick<Parametres, 'deviseParDefaut'> }): Operation {
  const s = validerOuLever(schemaSaisieOperation, saisie);
  return validerOuLever(
    schemaOperation,
    deriver({
      id: genererId(),
      creeLe: ctx.maintenant,
      modifieLe: ctx.maintenant,
      creePar: ctx.poste,
      modifiePar: ctx.poste,
      version: 1,
      supprimeLe: null,
      supprimePar: null,
      dateHeure: s.dateHeure,
      jour: '',
      operateur: s.operateur,
      type: s.type,
      montantCentimes: s.montantCentimes,
      devise: s.devise ?? ctx.parametres.deviseParDefaut,
      fraisCentimes: s.fraisCentimes ?? 0,
      commissionCentimes: s.commissionCentimes ?? 0,
      reference: s.reference,
      mtcn: s.mtcn,
      client: s.client,
      commentaire: s.commentaire,
      statut: s.statut ?? 'validee',
      importId: s.importId,
      ligneImport: s.ligneImport,
      empreinte: '',
      refNormalisee: '',
    }),
  );
}

/** Crée une opération (validée par défaut). */
export async function creerOperation(saisie: SaisieOperation): Promise<Operation> {
  validerOuLever(schemaSaisieOperation, saisie);
  return db.transaction('rw', tablesEcriture(), async () => {
    const ctx = await contexteEcriture();
    const op = construireOperation(saisie, ctx);
    await verifierJoursModifiables([op.jour]);
    await db.operations.add(op);
    await ecrireAudit(ctx, {
      action: 'creation',
      entite: 'operation',
      entiteId: op.id,
      resume: `Création : ${decrireOperation(op)}${op.statut === 'brouillon' ? ' (brouillon)' : ''}`,
      apres: op,
    });
    await ecrireOutbox(ctx, 'operation', op.id, 'upsert', op.version);
    return op;
  });
}

async function chargerOuLever(id: string): Promise<Operation> {
  const op = await db.operations.get(id);
  if (!op) throw new ErreurIntrouvable('Opération', id);
  return op;
}

/** Applique une transformation dans une transaction, avec verrou, audit et outbox. */
async function transformer(
  id: string,
  action: ActionAudit,
  transformation: (op: Operation, ctx: ContexteEcriture) => Operation,
  resume: (avant: Operation, apres: Operation) => string,
  options: OptionsEcriture = {},
): Promise<Operation> {
  return db.transaction('rw', tablesEcriture(), async () => {
    const ctx = await contexteEcriture();
    const avant = await chargerOuLever(id);
    if (options.versionAttendue !== undefined && options.versionAttendue !== avant.version) {
      throw new ErreurConflitVersion(options.versionAttendue, avant.version);
    }
    const apres = validerOuLever(
      schemaOperation,
      deriver({ ...transformation(structuredClone(avant), ctx), modifieLe: ctx.maintenant, modifiePar: ctx.poste, version: avant.version + 1 }),
    );
    await verifierJoursModifiables([avant.jour, apres.jour]);
    await db.operations.put(apres);
    await ecrireAudit(ctx, { action, entite: 'operation', entiteId: id, resume: resume(avant, apres), avant, apres });
    await ecrireOutbox(ctx, 'operation', id, 'upsert', apres.version);
    return apres;
  });
}

function exigerActive(op: Operation): void {
  if (op.supprimeLe !== null) throw new ErreurEtatInvalide('Cette opération est dans la corbeille : restaurez-la d’abord.');
}

/** Modifie une opération brouillon ou validée (champs de saisie). */
export async function modifierOperation(
  id: string,
  modifications: ModificationsOperation,
  options: OptionsEcriture = {},
): Promise<Operation> {
  const valides = validerOuLever(schemaSaisieOperation.partial(), modifications);
  return transformer(
    id,
    'modification',
    (op) => {
      exigerActive(op);
      if (op.statut === 'annulee') throw new ErreurEtatInvalide('Une opération annulée ne peut plus être modifiée.');
      const fusion: Operation = { ...op };
      for (const [cle, valeur] of Object.entries(valides)) {
        if (valeur !== undefined && cle !== 'statut' && cle !== 'importId' && cle !== 'ligneImport') {
          (fusion as unknown as Record<string, unknown>)[cle] = valeur;
        }
      }
      return fusion;
    },
    (_avant, apres) => `Modification : ${decrireOperation(apres)}`,
    options,
  );
}

/** Passe un brouillon en `validee`. */
export async function validerOperation(id: string, options: OptionsEcriture = {}): Promise<Operation> {
  return transformer(
    id,
    'validation',
    (op) => {
      exigerActive(op);
      if (op.statut !== 'brouillon') throw new ErreurEtatInvalide('Seul un brouillon peut être validé.');
      return { ...op, statut: 'validee' };
    },
    (_avant, apres) => `Validation : ${decrireOperation(apres)}`,
    options,
  );
}

/** Annule une opération (motif obligatoire). Elle reste visible mais ne compte plus. */
export async function annulerOperation(id: string, motif: string, options: OptionsEcriture = {}): Promise<Operation> {
  const texte = motif.trim();
  if (texte.length < LONGUEUR_MIN_MOTIF) {
    throw new ErreurValidation([
      { chemin: 'motifAnnulation', message: `Le motif d’annulation est obligatoire (${LONGUEUR_MIN_MOTIF} caractères minimum).` },
    ]);
  }
  return transformer(
    id,
    'annulation',
    (op) => {
      exigerActive(op);
      if (op.statut === 'annulee') throw new ErreurEtatInvalide('Cette opération est déjà annulée.');
      return { ...op, statut: 'annulee', motifAnnulation: texte };
    },
    (_avant, apres) => `Annulation : ${decrireOperation(apres)} — motif : ${texte}`,
    options,
  );
}

/** Suppression logique : l'opération part dans la corbeille. */
export async function supprimerOperation(id: string, options: OptionsEcriture = {}): Promise<Operation> {
  return transformer(
    id,
    'suppression',
    (op, ctx) => {
      exigerActive(op);
      return { ...op, supprimeLe: ctx.maintenant, supprimePar: ctx.poste };
    },
    (_avant, apres) => `Mise à la corbeille : ${decrireOperation(apres)}`,
    options,
  );
}

/** Restaure une opération depuis la corbeille. */
export async function restaurerOperation(id: string, options: OptionsEcriture = {}): Promise<Operation> {
  return transformer(
    id,
    'restauration',
    (op) => {
      if (op.supprimeLe === null) throw new ErreurEtatInvalide('Cette opération n’est pas dans la corbeille.');
      return { ...op, supprimeLe: null, supprimePar: null };
    },
    (_avant, apres) => `Restauration : ${decrireOperation(apres)}`,
    options,
  );
}

/**
 * Suppression définitive d'opérations de la corbeille (l'audit est conservé, avec l'état avant).
 * Autorisée même si la journée est clôturée : une opération de la corbeille ne compte pas.
 */
export async function purgerOperations(ids: readonly string[]): Promise<number> {
  return db.transaction('rw', tablesEcriture(), async () => {
    const ctx = await contexteEcriture();
    for (const id of ids) {
      const op = await chargerOuLever(id);
      if (op.supprimeLe === null) {
        throw new ErreurEtatInvalide('Seule une opération de la corbeille peut être supprimée définitivement.');
      }
      await db.operations.delete(id);
      await ecrireAudit(ctx, {
        action: 'purge',
        entite: 'operation',
        entiteId: id,
        resume: `Suppression définitive : ${decrireOperation(op)}`,
        avant: op,
      });
      await ecrireOutbox(ctx, 'operation', id, 'delete', op.version + 1);
    }
    return ids.length;
  });
}

export async function purgerOperation(id: string): Promise<void> {
  await purgerOperations([id]);
}

// ─── Lecture ────────────────────────────────────────────────────────────────

export async function obtenirOperation(id: string): Promise<Operation | undefined> {
  return db.operations.get(id);
}

export interface FiltresOperations {
  /** Premier jour inclus. */
  debut?: Jour | undefined;
  /** Dernier jour inclus. */
  fin?: Jour | undefined;
  operateurs?: readonly Operateur[] | undefined;
  types?: readonly TypeOperation[] | undefined;
  statuts?: readonly StatutOperation[] | undefined;
  montantMinCentimes?: number | undefined;
  montantMaxCentimes?: number | undefined;
  /** Recherche (sans accents ni casse) dans référence, MTCN, client, commentaire, motif. */
  texte?: string | undefined;
  importId?: string | undefined;
  /** `exclure` (défaut), `inclure`, ou `seulement` (corbeille). */
  supprimees?: 'exclure' | 'inclure' | 'seulement' | undefined;
}

export type TriOperations = 'date_desc' | 'date_asc' | 'montant_desc' | 'montant_asc';

export interface PaginationOperations extends Pagination {
  tri?: TriOperations;
}

/** Prédicat en mémoire correspondant aux filtres (réutilisable par d'autres écrans). */
/**
 * Texte normalisé dans lequel la recherche cherche (référence, MTCN, client, commentaire, motif).
 * Mémorisé par objet : les opérations des données de calcul partagées sont stables d'une frappe
 * à l'autre, la normalisation Unicode n'est donc faite qu'une fois par opération.
 */
const contenusRecherche = new WeakMap<Operation, string>();
function contenuRecherche(op: Operation): string {
  let contenu = contenusRecherche.get(op);
  if (contenu === undefined) {
    contenu = normaliserTexteRecherche([op.reference, op.mtcn, op.client, op.commentaire, op.motifAnnulation].filter(Boolean).join(' '));
    contenusRecherche.set(op, contenu);
  }
  return contenu;
}

export function predicatOperations(filtres: FiltresOperations): (op: Operation) => boolean {
  const operateurs = filtres.operateurs?.length ? new Set(filtres.operateurs) : null;
  const types = filtres.types?.length ? new Set(filtres.types) : null;
  const statuts = filtres.statuts?.length ? new Set(filtres.statuts) : null;
  const texte = filtres.texte ? normaliserTexteRecherche(filtres.texte) : '';
  const texteRef = filtres.texte ? normaliserReference(filtres.texte) : '';
  const supprimees = filtres.supprimees ?? 'exclure';
  return (op) => {
    if (supprimees === 'exclure' && op.supprimeLe !== null) return false;
    if (supprimees === 'seulement' && op.supprimeLe === null) return false;
    if (filtres.debut !== undefined && op.jour < filtres.debut) return false;
    if (filtres.fin !== undefined && op.jour > filtres.fin) return false;
    if (operateurs && !operateurs.has(op.operateur)) return false;
    if (types && !types.has(op.type)) return false;
    if (statuts && !statuts.has(op.statut)) return false;
    if (filtres.montantMinCentimes !== undefined && op.montantCentimes < filtres.montantMinCentimes) return false;
    if (filtres.montantMaxCentimes !== undefined && op.montantCentimes > filtres.montantMaxCentimes) return false;
    if (filtres.importId !== undefined && op.importId !== filtres.importId) return false;
    if (texte !== '') {
      if (!contenuRecherche(op).includes(texte) && !(texteRef !== '' && op.refNormalisee.includes(texteRef))) return false;
    }
    return true;
  };
}

/**
 * Liste filtrée et paginée. Le tri par date s'appuie sur l'index `[jour+dateHeure]` ;
 * le tri par montant se fait en mémoire après filtrage.
 */
export async function listerOperations(
  filtres: FiltresOperations = {},
  pagination: PaginationOperations = {},
): Promise<PageResultat<Operation>> {
  const offset = pagination.offset ?? 0;
  const limite = pagination.limite ?? LIMITE_PAR_DEFAUT;
  const tri = pagination.tri ?? 'date_desc';
  const predicat = predicatOperations(filtres);

  if (tri === 'montant_desc' || tri === 'montant_asc') {
    const base = filtres.importId
      ? db.operations.where('importId').equals(filtres.importId)
      : db.operations.where('[jour+dateHeure]').between(...intervalleJours(filtres.debut, filtres.fin), true, true);
    const tous = await base.filter(predicat).toArray();
    const sens = tri === 'montant_desc' ? -1 : 1;
    tous.sort((a, b) => sens * (a.montantCentimes - b.montantCentimes) || (a.dateHeure < b.dateHeure ? 1 : -1));
    return { elements: tous.slice(offset, offset + limite), total: tous.length, offset, limite };
  }

  if (filtres.importId) {
    const tous = await db.operations.where('importId').equals(filtres.importId).filter(predicat).toArray();
    tous.sort((a, b) => (a.dateHeure < b.dateHeure ? -1 : a.dateHeure > b.dateHeure ? 1 : 0));
    if (tri === 'date_desc') tous.reverse();
    return { elements: tous.slice(offset, offset + limite), total: tous.length, offset, limite };
  }

  // Statuts peu nombreux (brouillons, annulées) : index `[statut+jour]`, sans parcourir tout l'historique.
  const statuts = filtres.statuts ?? [];
  if (statuts.length > 0 && !statuts.includes('validee')) {
    const [bas, haut] = intervalleJours(filtres.debut, filtres.fin);
    const lots = await Promise.all(
      statuts.map((statut) => db.operations.where('[statut+jour]').between([statut, bas[0]], [statut, haut[0]], true, true).toArray()),
    );
    const tous = lots.flat().filter(predicat).sort(ordreChronologique);
    if (tri === 'date_desc') tous.reverse();
    return { elements: tous.slice(offset, offset + limite), total: tous.length, offset, limite };
  }

  let collection = db.operations
    .where('[jour+dateHeure]')
    .between(...intervalleJours(filtres.debut, filtres.fin), true, true)
    .filter(predicat);
  if (tri === 'date_desc') collection = collection.reverse();
  const total = filtreSurPeriodeEtCorbeilleSeulement(filtres) ? await compterParIndex(filtres) : await collection.count();
  const elements = await collection.offset(offset).limit(limite).toArray();
  return { elements, total, offset, limite };
}

/** Ordre de l'index `[jour+dateHeure]` (à égalité : clé primaire). */
function ordreChronologique(a: Operation, b: Operation): number {
  if (a.jour !== b.jour) return a.jour < b.jour ? -1 : 1;
  if (a.dateHeure !== b.dateHeure) return a.dateHeure < b.dateHeure ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Vrai si seuls la période et le traitement de la corbeille filtrent (cas de la liste non filtrée). */
function filtreSurPeriodeEtCorbeilleSeulement(filtres: FiltresOperations): boolean {
  return (
    !filtres.operateurs?.length &&
    !filtres.types?.length &&
    !filtres.statuts?.length &&
    filtres.montantMinCentimes === undefined &&
    filtres.montantMaxCentimes === undefined &&
    !filtres.texte &&
    filtres.importId === undefined
  );
}

/**
 * Nombre d'opérations d'une période, corbeille exclue, incluse ou seule, par les index : sans
 * lire les opérations (le comptage avec filtre en mémoire désérialisait tout l'historique).
 */
async function compterParIndex(filtres: FiltresOperations): Promise<number> {
  const supprimees = filtres.supprimees ?? 'exclure';
  const dansPeriode = supprimees === 'seulement' ? 0 : await db.operations.where('[jour+dateHeure]').between(...intervalleJours(filtres.debut, filtres.fin), true, true).count();
  if (supprimees === 'inclure') return dansPeriode;
  // Les opérations en corbeille sont les seules indexées sur `supprimeLe` (null n'est pas indexé).
  const enCorbeille = await db.operations
    .where('supprimeLe')
    .above('')
    .filter((op) => (filtres.debut === undefined || op.jour >= filtres.debut) && (filtres.fin === undefined || op.jour <= filtres.fin))
    .count();
  return supprimees === 'exclure' ? dansPeriode - enCorbeille : enCorbeille;
}

/** Opérations non supprimées d'un jour (tous statuts), ordre chronologique. */
export async function listerOperationsDuJour(jour: Jour): Promise<Operation[]> {
  return db.operations
    .where('[jour+dateHeure]')
    .between(...intervalleJours(jour, jour), true, true)
    .filter((op) => op.supprimeLe === null)
    .toArray();
}

/** Toutes les opérations (calculs de balance, alertes). Le domaine filtre lui-même. */
export async function listerToutesOperations(): Promise<Operation[]> {
  return db.operations.toArray();
}

/** Opérations validées (base des balances ; le domaine écarte supprimées et autres devises). */
export async function listerOperationsValidees(): Promise<Operation[]> {
  return db.operations.where('statut').equals('validee').toArray();
}

/** Cherche les doublons potentiels d'une saisie (D-08) avant enregistrement. */
export async function trouverDoublonsPotentiels(
  candidat: SaisieOperation & { id?: string },
): Promise<ResultatDoublons<Operation>> {
  const parametres = await lireParametres();
  const cle = referenceDoublon(candidat);
  const instant = new Date(candidat.dateHeure).getTime();
  const fenetre = parametres.fenetreDoublonMinutes * 60_000;
  const [parReference, parDate] = await Promise.all([
    cle ? db.operations.where('[operateur+refNormalisee]').equals([candidat.operateur, cle]).toArray() : Promise.resolve([]),
    db.operations
      .where('[operateur+dateHeure]')
      .between(
        [candidat.operateur, new Date(instant - fenetre).toISOString()],
        [candidat.operateur, new Date(instant + fenetre).toISOString()],
        true,
        true,
      )
      .toArray(),
  ]);
  const uniques = new Map([...parReference, ...parDate].map((o) => [o.id, o]));
  return detecterDoublons({ ...candidat, dateHeure: normaliserDateHeure(candidat.dateHeure) }, [...uniques.values()], parametres);
}
