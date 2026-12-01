/**
 * Filtres de la liste des opérations ⇄ paramètres d'URL (`/operations?statut=brouillon&operateur=WU,RIA`).
 * L'URL est la source de vérité : les autres écrans y renvoient, et un filtre se partage par lien.
 *
 * Paramètres : `debut`, `fin`, `jour` (raccourci debut = fin), `operateur` (liste séparée par des
 * virgules), `type`, `statut` (liste), `min`, `max` (montants décimaux), `q`, `import`, `corbeille`
 * (`inclure` | `seulement`), `offset`.
 */
import { centimesVersTexteDecimal, parserMontant } from '@/domaine/montants';
import { estJourValide } from '@/domaine/dates';
import { estOperateur } from '@/domaine/operateurs';
import { STATUTS_OPERATION, TYPES_OPERATION, type StatutOperation, type TypeOperation } from '@/domaine/types';
import type { FiltresOperations } from '@/donnees/operations';

export const LIMITE_PAGE = 25;

function liste(params: URLSearchParams, cle: string): string[] {
  return params
    .getAll(cle)
    .flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter(Boolean);
}

function montant(params: URLSearchParams, cle: string): number | undefined {
  const v = params.get(cle);
  if (!v) return undefined;
  const r = parserMontant(v);
  return r.ok && r.centimes >= 0 ? r.centimes : undefined;
}

export function filtresDepuisUrl(params: URLSearchParams): FiltresOperations {
  const jour = params.get('jour');
  const debut = params.get('debut') ?? jour ?? '';
  const fin = params.get('fin') ?? jour ?? '';
  const operateurs = liste(params, 'operateur').map((v) => v.toUpperCase()).filter(estOperateur);
  const types = liste(params, 'type').map((v) => v.toUpperCase()).filter((v): v is TypeOperation => (TYPES_OPERATION as readonly string[]).includes(v));
  const statuts = liste(params, 'statut').map((v) => v.toLowerCase()).filter((v): v is StatutOperation => (STATUTS_OPERATION as readonly string[]).includes(v));
  const corbeille = params.get('corbeille');
  const texte = params.get('q')?.trim();
  const importId = params.get('import');
  const min = montant(params, 'min');
  const max = montant(params, 'max');
  return {
    ...(estJourValide(debut) ? { debut } : {}),
    ...(estJourValide(fin) ? { fin } : {}),
    ...(operateurs.length ? { operateurs } : {}),
    ...(types.length ? { types } : {}),
    ...(statuts.length ? { statuts } : {}),
    ...(min !== undefined ? { montantMinCentimes: min } : {}),
    ...(max !== undefined ? { montantMaxCentimes: max } : {}),
    ...(texte ? { texte } : {}),
    ...(importId ? { importId } : {}),
    ...(corbeille === 'inclure' || corbeille === 'seulement' ? { supprimees: corbeille } : {}),
  };
}

export function offsetDepuisUrl(params: URLSearchParams): number {
  const n = Number(params.get('offset'));
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/** Remplace (ou retire) un ou plusieurs paramètres ; revient à la première page. */
export function avecParametres(params: URLSearchParams, modifs: Record<string, string | readonly string[] | null | undefined>): URLSearchParams {
  const suivant = new URLSearchParams(params);
  // Le raccourci `jour` est converti en debut/fin pour pouvoir les modifier séparément.
  const jour = suivant.get('jour');
  if (jour) {
    suivant.delete('jour');
    if (!suivant.has('debut')) suivant.set('debut', jour);
    if (!suivant.has('fin')) suivant.set('fin', jour);
  }
  for (const [cle, valeur] of Object.entries(modifs)) {
    suivant.delete(cle);
    const v = typeof valeur === 'string' ? valeur : valeur?.length ? valeur.join(',') : '';
    if (v) suivant.set(cle, v);
  }
  if (!('offset' in modifs)) suivant.delete('offset');
  return suivant;
}

/** Texte décimal d'un montant en centimes pour l'URL (« 12.5 »). */
export function montantPourUrl(centimes: number | undefined): string {
  return centimes === undefined ? '' : centimesVersTexteDecimal(centimes, '.');
}

export function compterFiltresActifs(f: FiltresOperations): number {
  return [
    f.debut !== undefined || f.fin !== undefined,
    Boolean(f.operateurs?.length),
    Boolean(f.types?.length),
    Boolean(f.statuts?.length),
    f.montantMinCentimes !== undefined || f.montantMaxCentimes !== undefined,
    Boolean(f.texte),
    Boolean(f.importId),
    f.supprimees !== undefined,
  ].filter(Boolean).length;
}
