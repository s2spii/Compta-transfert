/**
 * Repository des dépôts en banque (même contrat que les opérations : audit + outbox par écriture,
 * verrou des journées clôturées, corbeille). Les pièces jointes sont écrites dans la même
 * transaction que le dépôt.
 */
import { formaterDateHeure, jourLocal, normaliserDateHeure, type Jour } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_COURTS_OPERATEUR, masquerCompte } from '@/domaine/operateurs';
import { schemaDepot, schemaSaisieDepot, schemaSaisieDepotChamps, type SaisieDepot } from '@/domaine/schemas';
import { nettoyerTexte, normaliserTexteRecherche } from '@/domaine/texte';
import type { ActionAudit, Depot, Operateur, StatutDepot } from '@/domaine/types';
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
import { LONGUEUR_MIN_MOTIF } from './operations';
import { LIMITE_PAR_DEFAUT, type PageResultat, type Pagination } from './pagination';
import { preparerPieceJointe } from './piecesJointes';

export interface OptionsEcritureDepot {
  versionAttendue?: number;
  /** Nouveau justificatif ; `null` pour retirer le justificatif existant. */
  pieceJointe?: Blob | null;
}

const tablesEcriture = () => [db.depots, db.piecesJointes, db.journees, ...TABLES_TRACE()];

/** « Dépôt de 500,00 € (30/11/2026 17:00) — WU 300,00 €, RIA 200,00 € ». */
export function decrireDepot(d: Pick<Depot, 'montantCentimes' | 'devise' | 'dateHeure' | 'repartition'>): string {
  const lignes = d.repartition.map((l) => `${LIBELLES_COURTS_OPERATEUR[l.operateur]} ${formaterMontant(l.montantCentimes, d.devise)}`);
  return `dépôt de ${formaterMontant(d.montantCentimes, d.devise)} (${formaterDateHeure(d.dateHeure)}) — ${lignes.join(', ')}`;
}

function deriver(depot: Depot): Depot {
  const dateHeure = normaliserDateHeure(depot.dateHeure);
  return sansIndefinis({
    ...depot,
    dateHeure,
    jour: jourLocal(dateHeure),
    reference: nettoyerTexte(depot.reference),
    banque: nettoyerTexte(depot.banque),
    compteMasque: masquerCompte(depot.compteMasque),
    commentaire: nettoyerTexte(depot.commentaire),
    motifAnnulation: nettoyerTexte(depot.motifAnnulation),
  });
}

/** Les saisies peuvent contenir un numéro de compte complet : il est masqué avant validation. */
function masquerSaisie<T extends { compteMasque?: string | undefined }>(saisie: T): T {
  return 'compteMasque' in saisie ? { ...saisie, compteMasque: masquerCompte(saisie.compteMasque) } : saisie;
}

/** Crée un dépôt (et son justificatif éventuel). */
export async function creerDepot(saisie: SaisieDepot, options: Pick<OptionsEcritureDepot, 'pieceJointe'> = {}): Promise<Depot> {
  const s = validerOuLever(schemaSaisieDepot, masquerSaisie(saisie));
  return db.transaction('rw', tablesEcriture(), async () => {
    const ctx = await contexteEcriture();
    const pj = options.pieceJointe ? preparerPieceJointe(options.pieceJointe, undefined, ctx.maintenant) : undefined;
    const depot = validerOuLever(
      schemaDepot,
      deriver({
        id: genererId(),
        creeLe: ctx.maintenant,
        modifieLe: ctx.maintenant,
        creePar: ctx.poste,
        modifiePar: ctx.poste,
        version: 1,
        supprimeLe: null,
        supprimePar: null,
        ...s,
        jour: '',
        devise: s.devise ?? ctx.parametres.deviseParDefaut,
        statut: 'valide',
        pieceJointeId: pj?.id ?? s.pieceJointeId,
      }),
    );
    await verifierJoursModifiables([depot.jour]);
    if (pj) {
      await db.piecesJointes.add(pj);
      await ecrireOutbox(ctx, 'piece_jointe', pj.id, 'upsert', 1);
    }
    await db.depots.add(depot);
    await ecrireAudit(ctx, { action: 'creation', entite: 'depot', entiteId: depot.id, resume: `Création : ${decrireDepot(depot)}`, apres: depot });
    await ecrireOutbox(ctx, 'depot', depot.id, 'upsert', depot.version);
    return depot;
  });
}

async function chargerOuLever(id: string): Promise<Depot> {
  const depot = await db.depots.get(id);
  if (!depot) throw new ErreurIntrouvable('Dépôt', id);
  return depot;
}

async function transformer(
  id: string,
  action: ActionAudit,
  transformation: (d: Depot, ctx: ContexteEcriture) => Depot,
  resume: (apres: Depot) => string,
  options: OptionsEcritureDepot = {},
): Promise<Depot> {
  return db.transaction('rw', tablesEcriture(), async () => {
    const ctx = await contexteEcriture();
    const avant = await chargerOuLever(id);
    if (options.versionAttendue !== undefined && options.versionAttendue !== avant.version) {
      throw new ErreurConflitVersion(options.versionAttendue, avant.version);
    }
    const intermediaire = transformation(structuredClone(avant), ctx);
    if (options.pieceJointe !== undefined) {
      if (avant.pieceJointeId) {
        await db.piecesJointes.delete(avant.pieceJointeId);
        await ecrireOutbox(ctx, 'piece_jointe', avant.pieceJointeId, 'delete', 1);
      }
      delete intermediaire.pieceJointeId;
      if (options.pieceJointe !== null) {
        const pj = preparerPieceJointe(options.pieceJointe, undefined, ctx.maintenant);
        await db.piecesJointes.add(pj);
        await ecrireOutbox(ctx, 'piece_jointe', pj.id, 'upsert', 1);
        intermediaire.pieceJointeId = pj.id;
      }
    }
    const apres = validerOuLever(
      schemaDepot,
      deriver({ ...intermediaire, modifieLe: ctx.maintenant, modifiePar: ctx.poste, version: avant.version + 1 }),
    );
    await verifierJoursModifiables([avant.jour, apres.jour]);
    await db.depots.put(apres);
    await ecrireAudit(ctx, { action, entite: 'depot', entiteId: id, resume: resume(apres), avant, apres });
    await ecrireOutbox(ctx, 'depot', id, 'upsert', apres.version);
    return apres;
  });
}

function exigerActif(d: Depot): void {
  if (d.supprimeLe !== null) throw new ErreurEtatInvalide('Ce dépôt est dans la corbeille : restaurez-le d’abord.');
}

/** Champs facultatifs d'un dépôt qu'une modification peut effacer explicitement avec `null`. */
export const CHAMPS_DEPOT_EFFACABLES = ['reference', 'banque', 'compteMasque', 'commentaire'] as const;
export type ChampDepotEffacable = (typeof CHAMPS_DEPOT_EFFACABLES)[number];

/**
 * Modifications d'un dépôt : un champ absent (ou `undefined`) reste inchangé ; un champ
 * facultatif à `null` est effacé (ex. retirer le compte bancaire).
 */
export type ModificationsDepot = Omit<Partial<SaisieDepot>, ChampDepotEffacable> & {
  [C in ChampDepotEffacable]?: string | null | undefined;
};

/** Modifie un dépôt valide ; `options.pieceJointe` remplace (Blob) ou retire (`null`) le justificatif. */
export async function modifierDepot(id: string, modifications: ModificationsDepot, options: OptionsEcritureDepot = {}): Promise<Depot> {
  const aEffacer = CHAMPS_DEPOT_EFFACABLES.filter((c) => modifications[c] === null);
  const saisies = Object.fromEntries(
    Object.entries(modifications).filter(([cle, valeur]) => !(valeur === null && (CHAMPS_DEPOT_EFFACABLES as readonly string[]).includes(cle))),
  ) as Partial<SaisieDepot>;
  // Un `null` sur un champ obligatoire n'est pas retiré : la validation le refuse.
  const valides = validerOuLever(schemaSaisieDepotChamps.partial(), masquerSaisie(saisies));
  return transformer(
    id,
    'modification',
    (d) => {
      exigerActif(d);
      if (d.statut === 'annule') throw new ErreurEtatInvalide('Un dépôt annulé ne peut plus être modifié.');
      const fusion: Depot = { ...d };
      for (const [cle, valeur] of Object.entries(valides)) {
        if (valeur !== undefined) (fusion as unknown as Record<string, unknown>)[cle] = valeur;
      }
      for (const cle of aEffacer) delete fusion[cle];
      return fusion;
    },
    (apres) => `Modification : ${decrireDepot(apres)}`,
    options,
  );
}

export async function annulerDepot(id: string, motif: string, options: OptionsEcritureDepot = {}): Promise<Depot> {
  const texte = motif.trim();
  if (texte.length < LONGUEUR_MIN_MOTIF) {
    throw new ErreurValidation([
      { chemin: 'motifAnnulation', message: `Le motif d’annulation est obligatoire (${LONGUEUR_MIN_MOTIF} caractères minimum).` },
    ]);
  }
  return transformer(
    id,
    'annulation',
    (d) => {
      exigerActif(d);
      if (d.statut === 'annule') throw new ErreurEtatInvalide('Ce dépôt est déjà annulé.');
      return { ...d, statut: 'annule', motifAnnulation: texte };
    },
    (apres) => `Annulation : ${decrireDepot(apres)} — motif : ${texte}`,
    options,
  );
}

export async function supprimerDepot(id: string, options: OptionsEcritureDepot = {}): Promise<Depot> {
  return transformer(
    id,
    'suppression',
    (d, ctx) => {
      exigerActif(d);
      return { ...d, supprimeLe: ctx.maintenant, supprimePar: ctx.poste };
    },
    (apres) => `Mise à la corbeille : ${decrireDepot(apres)}`,
    options,
  );
}

export async function restaurerDepot(id: string, options: OptionsEcritureDepot = {}): Promise<Depot> {
  return transformer(
    id,
    'restauration',
    (d) => {
      if (d.supprimeLe === null) throw new ErreurEtatInvalide('Ce dépôt n’est pas dans la corbeille.');
      return { ...d, supprimeLe: null, supprimePar: null };
    },
    (apres) => `Restauration : ${decrireDepot(apres)}`,
    options,
  );
}

/** Suppression définitive de dépôts de la corbeille (et de leurs justificatifs). */
export async function purgerDepots(ids: readonly string[]): Promise<number> {
  return db.transaction('rw', tablesEcriture(), async () => {
    const ctx = await contexteEcriture();
    for (const id of ids) {
      const d = await chargerOuLever(id);
      if (d.supprimeLe === null) throw new ErreurEtatInvalide('Seul un dépôt de la corbeille peut être supprimé définitivement.');
      if (d.pieceJointeId) {
        await db.piecesJointes.delete(d.pieceJointeId);
        await ecrireOutbox(ctx, 'piece_jointe', d.pieceJointeId, 'delete', 1);
      }
      await db.depots.delete(id);
      await ecrireAudit(ctx, { action: 'purge', entite: 'depot', entiteId: id, resume: `Suppression définitive : ${decrireDepot(d)}`, avant: d });
      await ecrireOutbox(ctx, 'depot', id, 'delete', d.version + 1);
    }
    return ids.length;
  });
}

export async function purgerDepot(id: string): Promise<void> {
  await purgerDepots([id]);
}

// ─── Lecture ────────────────────────────────────────────────────────────────

export async function obtenirDepot(id: string): Promise<Depot | undefined> {
  return db.depots.get(id);
}

export interface FiltresDepots {
  debut?: Jour | undefined;
  fin?: Jour | undefined;
  /** Dépôts dont la répartition concerne au moins un de ces opérateurs. */
  operateurs?: readonly Operateur[] | undefined;
  statuts?: readonly StatutDepot[] | undefined;
  /** Recherche dans référence, banque, commentaire. */
  texte?: string | undefined;
  supprimees?: 'exclure' | 'inclure' | 'seulement' | undefined;
}

export function predicatDepots(filtres: FiltresDepots): (d: Depot) => boolean {
  const operateurs = filtres.operateurs?.length ? new Set(filtres.operateurs) : null;
  const statuts = filtres.statuts?.length ? new Set(filtres.statuts) : null;
  const texte = filtres.texte ? normaliserTexteRecherche(filtres.texte) : '';
  const supprimees = filtres.supprimees ?? 'exclure';
  return (d) => {
    if (supprimees === 'exclure' && d.supprimeLe !== null) return false;
    if (supprimees === 'seulement' && d.supprimeLe === null) return false;
    if (filtres.debut !== undefined && d.jour < filtres.debut) return false;
    if (filtres.fin !== undefined && d.jour > filtres.fin) return false;
    if (statuts && !statuts.has(d.statut)) return false;
    if (operateurs && !d.repartition.some((l) => operateurs.has(l.operateur))) return false;
    if (texte !== '') {
      const contenu = normaliserTexteRecherche([d.reference, d.banque, d.commentaire, d.motifAnnulation].filter(Boolean).join(' '));
      if (!contenu.includes(texte)) return false;
    }
    return true;
  };
}

/** Dépôts filtrés, du plus récent au plus ancien (ou l'inverse avec `croissant`). */
export async function listerDepots(
  filtres: FiltresDepots = {},
  pagination: Pagination & { croissant?: boolean } = {},
): Promise<PageResultat<Depot>> {
  const offset = pagination.offset ?? 0;
  const limite = pagination.limite ?? LIMITE_PAR_DEFAUT;
  let collection = db.depots
    .where('[jour+dateHeure]')
    .between([filtres.debut ?? '', ''], [filtres.fin ?? '￿', '￿'], true, true)
    .filter(predicatDepots(filtres));
  if (!pagination.croissant) collection = collection.reverse();
  const total = await collection.count();
  const elements = await collection.offset(offset).limit(limite).toArray();
  return { elements, total, offset, limite };
}

/** Tous les dépôts (calculs ; le domaine écarte annulés et supprimés). */
export async function listerTousDepots(): Promise<Depot[]> {
  return db.depots.toArray();
}
