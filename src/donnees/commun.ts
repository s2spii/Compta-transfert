/**
 * Briques internes des repositories (non destinées aux pages).
 *
 * Toutes ces fonctions doivent être appelées À L'INTÉRIEUR d'une transaction Dexie qui inclut
 * les tables `parametres`, `audit` et `outbox` (voir `TABLES_ECRITURE`).
 */
import type { z } from 'zod';
import { fusionnerParametres } from '@/domaine/parametres';
import type { ActionAudit, ActionSynchro, EntiteAudit, EntiteSynchro, Parametres } from '@/domaine/types';
import { db } from './db';
import { ErreurValidation, type ProblemeValidation } from './erreurs';

/** Tables à inclure dans toute transaction d'écriture métier. */
export const TABLES_TRACE = () => [db.parametres, db.audit, db.outbox];

export function genererId(): string {
  return crypto.randomUUID();
}

let dernierHorodatage = '';
let compteurHorodatage = 0;

/**
 * Identifiant triable chronologiquement (`<ISO>_<compteur>_<aléa>`) pour le journal d'audit :
 * deux entrées écrites dans la même milliseconde gardent leur ordre d'écriture.
 */
export function genererIdChronologique(horodatage: string): string {
  if (horodatage === dernierHorodatage) {
    compteurHorodatage += 1;
  } else {
    dernierHorodatage = horodatage;
    compteurHorodatage = 0;
  }
  return `${horodatage}_${String(compteurHorodatage).padStart(4, '0')}_${crypto.randomUUID().slice(0, 8)}`;
}

export interface ContexteEcriture {
  poste: string;
  maintenant: string;
  parametres: Parametres;
}

/** Lit le poste (Paramètres › nomPoste) et fige l'horodatage de l'écriture. */
export async function contexteEcriture(): Promise<ContexteEcriture> {
  const parametres = fusionnerParametres(await db.parametres.get('parametres'));
  return { poste: parametres.nomPoste, maintenant: new Date().toISOString(), parametres };
}

export interface EntreeAuditSaisie {
  action: ActionAudit;
  entite: EntiteAudit;
  entiteId?: string | undefined;
  resume: string;
  avant?: unknown;
  apres?: unknown;
}

/** Ajoute une entrée au journal d'audit (append-only). */
export async function ecrireAudit(ctx: Pick<ContexteEcriture, 'poste' | 'maintenant'>, entree: EntreeAuditSaisie): Promise<void> {
  const id = genererIdChronologique(ctx.maintenant);
  await db.audit.add({
    id,
    horodatage: ctx.maintenant,
    poste: ctx.poste,
    action: entree.action,
    entite: entree.entite,
    ...(entree.entiteId !== undefined ? { entiteId: entree.entiteId } : {}),
    resume: entree.resume,
    ...(entree.avant !== undefined ? { avant: entree.avant } : {}),
    ...(entree.apres !== undefined ? { apres: entree.apres } : {}),
  });
  await ecrireOutbox(ctx, 'audit', id, 'upsert', 1);
}

/** Ajoute une entrée à l'outbox de synchronisation (aucun consommateur pour l'instant). */
export async function ecrireOutbox(
  ctx: Pick<ContexteEcriture, 'maintenant'>,
  entite: EntiteSynchro,
  entiteId: string,
  action: ActionSynchro,
  version: number,
): Promise<void> {
  await db.outbox.add({ entite, entiteId, action, horodatage: ctx.maintenant, version });
}

/** Valide avec un schéma Zod ou lève une `ErreurValidation` (messages français). */
export function validerOuLever<S extends z.ZodType>(schema: S, valeur: unknown): z.output<S> {
  const resultat = schema.safeParse(valeur);
  if (resultat.success) return resultat.data;
  const problemes: ProblemeValidation[] = resultat.error.issues.map((i) => ({
    chemin: i.path.map(String).join('.'),
    message: i.message,
  }));
  throw new ErreurValidation(problemes);
}

/** Copie sans les clés `undefined` (IndexedDB n'en a pas besoin et l'audit reste lisible). */
export function sansIndefinis<T extends object>(objet: T): T {
  const copie = { ...objet } as Record<string, unknown>;
  for (const cle of Object.keys(copie)) if (copie[cle] === undefined) delete copie[cle];
  return copie as T;
}
