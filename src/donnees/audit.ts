/**
 * Journal d'audit : append-only (aucune fonction de modification ni de suppression).
 */
import { decalerJour, jourVersDate, type Jour } from '@/domaine/dates';
import { normaliserTexteRecherche } from '@/domaine/texte';
import type { ActionAudit, AuditEntree, EntiteAudit } from '@/domaine/types';
import { contexteEcriture, ecrireAudit, TABLES_TRACE, type EntreeAuditSaisie } from './commun';
import { db } from './db';
import type { PageResultat, Pagination } from './pagination';

export interface FiltresAudit {
  debut?: Jour | undefined;
  fin?: Jour | undefined;
  actions?: readonly ActionAudit[] | undefined;
  entites?: readonly EntiteAudit[] | undefined;
  entiteId?: string | undefined;
  /** Recherche dans le résumé et le poste. */
  texte?: string | undefined;
  /** Nom du poste (contient, sans accents ni casse). */
  poste?: string | undefined;
}

/**
 * Ajoute une entrée d'audit dans sa propre transaction. Pour les événements hors repositories
 * (sauvegarde, restauration, verrouillage…). Les repositories écrivent l'audit eux-mêmes.
 */
export async function journaliser(entree: EntreeAuditSaisie): Promise<void> {
  await db.transaction('rw', TABLES_TRACE(), async () => {
    const ctx = await contexteEcriture();
    await ecrireAudit(ctx, entree);
  });
}

export interface DescriptionExport {
  format: 'csv' | 'pdf' | 'json' | 'zip';
  /** Ce qui est exporté : « opérations du 01/12/2026 », « journal de balance »… */
  objet: string;
  nombreLignes: number;
  /** Filtres appliqués (copiés tels quels dans l'audit). */
  filtres?: unknown;
}

/** Trace un export (D-10 : chaque export est tracé dans l'audit). */
export async function journaliserExport(description: DescriptionExport): Promise<void> {
  await journaliser({
    action: 'export',
    entite: 'systeme',
    resume: `Export ${description.format.toUpperCase()} : ${description.objet} (${description.nombreLignes} ligne${description.nombreLignes > 1 ? 's' : ''})`,
    apres: description,
  });
}

/** Entrées d'audit filtrées, de la plus récente à la plus ancienne, paginées. */
export async function listerAudit(filtres: FiltresAudit = {}, pagination: Pagination = {}): Promise<PageResultat<AuditEntree>> {
  const offset = pagination.offset ?? 0;
  const limite = pagination.limite ?? 50;
  const borneBasse = filtres.debut ? jourVersDate(filtres.debut).toISOString() : '';
  const borneHaute = filtres.fin ? jourVersDate(decalerJour(filtres.fin, 1)).toISOString() : '￿';
  const actions = filtres.actions && filtres.actions.length > 0 ? new Set(filtres.actions) : null;
  const entites = filtres.entites && filtres.entites.length > 0 ? new Set(filtres.entites) : null;
  const texte = filtres.texte ? normaliserTexteRecherche(filtres.texte) : '';
  const poste = filtres.poste ? normaliserTexteRecherche(filtres.poste) : '';

  const collection = db.audit
    .where('horodatage')
    .between(borneBasse, borneHaute, true, false)
    .reverse()
    .filter(
      (e) =>
        (actions === null || actions.has(e.action)) &&
        (entites === null || entites.has(e.entite)) &&
        (filtres.entiteId === undefined || e.entiteId === filtres.entiteId) &&
        (poste === '' || normaliserTexteRecherche(e.poste).includes(poste)) &&
        (texte === '' || normaliserTexteRecherche(`${e.resume} ${e.poste}`).includes(texte)),
    );
  const total = await collection.count();
  const elements = await collection.offset(offset).limit(limite).toArray();
  return { elements, total, offset, limite };
}

/** Historique complet d'un enregistrement (ordre chronologique). */
export async function historiqueEntite(entite: EntiteAudit, entiteId: string): Promise<AuditEntree[]> {
  const entrees = await db.audit.where('[entite+entiteId]').equals([entite, entiteId]).toArray();
  return entrees.sort((a, b) => (a.horodatage < b.horodatage ? -1 : a.horodatage > b.horodatage ? 1 : 0));
}
