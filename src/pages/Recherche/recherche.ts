/**
 * Logique de la recherche globale : état ⇄ URL, reconnaissance d'un montant tapé dans le champ de
 * recherche, requêtes sur les opérations (données de calcul partagées, filtrage en mémoire) et les
 * dépôts (index Dexie, balayage unique pour la pagination).
 */
import { estJourValide } from '@/domaine/dates';
import { centimesVersTexteDecimal, parserMontant } from '@/domaine/montants';
import { estOperateur } from '@/domaine/operateurs';
import { normaliserTexteRecherche } from '@/domaine/texte';
import type { Depot, Operateur, Operation, StatutDepot, StatutOperation, TypeOperation } from '@/domaine/types';
import { operationsPourCalcul } from '@/donnees/cacheCalcul';
import { predicatDepots } from '@/donnees/depots';
import { db } from '@/donnees/db';
import { listerOperations, predicatOperations, type FiltresOperations } from '@/donnees/operations';

export type ElementRecherche = 'tous' | 'operations' | 'depots';

/** Filtres tels qu'ils vivent dans l'URL : uniquement des chaînes (vide = filtre inactif). */
export interface FiltresRecherche {
  q: string;
  debut: string;
  fin: string;
  operateur: string;
  type: string;
  statut: string;
  /** Montant minimum, texte décimal avec point (« 150.00 »). */
  min: string;
  max: string;
  element: ElementRecherche;
}

export const FILTRES_RECHERCHE_VIDES: FiltresRecherche = { q: '', debut: '', fin: '', operateur: '', type: '', statut: '', min: '', max: '', element: 'tous' };

const STATUTS_RECHERCHE: readonly StatutOperation[] = ['brouillon', 'validee', 'annulee'];
const TYPES_RECHERCHE: readonly TypeOperation[] = ['ENVOI', 'RECEPTION'];

export function filtresRechercheDepuisUrl(params: URLSearchParams): FiltresRecherche {
  const lire = (cle: string) => params.get(cle) ?? '';
  const jour = (cle: string) => (estJourValide(lire(cle)) ? lire(cle) : '');
  const montant = (cle: string) => (montantDepuisUrl(lire(cle)) !== null ? lire(cle) : '');
  const element = lire('element');
  return {
    q: lire('q'),
    debut: jour('debut'),
    fin: jour('fin'),
    operateur: estOperateur(lire('operateur')) ? lire('operateur') : '',
    type: (TYPES_RECHERCHE as readonly string[]).includes(lire('type')) ? lire('type') : '',
    statut: (STATUTS_RECHERCHE as readonly string[]).includes(lire('statut')) ? lire('statut') : '',
    min: montant('min'),
    max: montant('max'),
    element: element === 'operations' || element === 'depots' ? element : 'tous',
  };
}

export function filtresRechercheVersUrl(f: FiltresRecherche): URLSearchParams {
  const p = new URLSearchParams();
  for (const [cle, valeur] of Object.entries(f as unknown as Record<string, string>)) {
    if (valeur === '' || (cle === 'element' && valeur === 'tous')) continue;
    p.set(cle, valeur);
  }
  return p;
}

export const compterFiltresActifs = (f: FiltresRecherche): number => Object.entries(f as unknown as Record<string, string>).filter(([cle, v]) => v !== '' && !(cle === 'element' && v === 'tous')).length;

/** « 150.00 » (URL) → 15000 centimes ; `null` si absent ou invalide. */
export function montantDepuisUrl(texte: string): number | null {
  if (texte.trim() === '') return null;
  const r = parserMontant(texte, { separateurDecimal: '.' });
  return r.ok && r.centimes >= 0 ? r.centimes : null;
}

export const montantVersUrl = (centimes: number | null): string => (centimes === null ? '' : centimesVersTexteDecimal(centimes, '.'));

/**
 * Reconnaît un montant dans la saisie du champ de recherche : « 150 », « 150,00 », « 1 234,5 », « 150 € ».
 * Renvoie les centimes, ou `null` si la saisie n'est pas un montant.
 */
export function reconnaitreMontant(saisie: string): number | null {
  const texte = saisie.trim();
  if (!/^\d[\d\s.,]*\s*(€|eur)?$/i.test(texte)) return null;
  const r = parserMontant(texte);
  return r.ok && r.centimes > 0 ? r.centimes : null;
}

export interface ResultatRecherche<T> {
  elements: T[];
  total: number;
}

const BORNE_HAUTE = '\uffff';

function baseOperations(f: FiltresRecherche): FiltresOperations {
  const min = montantDepuisUrl(f.min);
  const max = montantDepuisUrl(f.max);
  return {
    debut: f.debut || undefined,
    fin: f.fin || undefined,
    operateurs: f.operateur ? [f.operateur as Operateur] : undefined,
    types: f.type ? [f.type as TypeOperation] : undefined,
    statuts: f.statut ? [f.statut as StatutOperation] : undefined,
    montantMinCentimes: min ?? undefined,
    montantMaxCentimes: max ?? undefined,
  };
}

/** Ordre décroissant de l'index `[jour+dateHeure]` (à égalité : clé primaire décroissante). */
function plusRecentDabord(a: Operation, b: Operation): number {
  if (a.jour !== b.jour) return a.jour < b.jour ? 1 : -1;
  if (a.dateHeure !== b.dateHeure) return a.dateHeure < b.dateHeure ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/**
 * Opérations correspondant aux filtres, du plus récent au plus ancien (`limite` premières).
 * Sans aucun filtre : liste paginée par index. Sinon : filtrage en mémoire sur les données de
 * calcul partagées (lues une fois, voir `cacheCalcul.ts`) — chaque frappe ne relit plus tout
 * l'historique.
 */
export async function rechercherOperations(f: FiltresRecherche, limite: number): Promise<ResultatRecherche<Operation>> {
  const q = f.q.trim();
  const montant = reconnaitreMontant(q);
  const base = baseOperations(f);
  const sansFiltre = q === '' && Object.values(base).every((v) => v === undefined);
  if (sansFiltre) {
    const page = await listerOperations({}, { offset: 0, limite });
    return { elements: page.elements, total: page.total };
  }
  const filtreBase = predicatOperations(base);
  // La saisie peut être un montant : on cherche alors aussi les opérations de ce montant exact.
  const filtreTexte = q === '' ? null : predicatOperations({ texte: q });
  const correspondantes = (await operationsPourCalcul()).filter(
    (o) => filtreBase(o) && (filtreTexte === null || (montant !== null && o.montantCentimes === montant) || filtreTexte(o)),
  );
  correspondantes.sort(plusRecentDabord);
  return { elements: correspondantes.slice(0, limite), total: correspondantes.length };
}

/** Les dépôts n'ont ni type d'opération ni statut « brouillon » : ces filtres les excluent. */
const STATUT_DEPOT: Partial<Record<StatutOperation, StatutDepot>> = { validee: 'valide', annulee: 'annule' };

export async function rechercherDepots(f: FiltresRecherche, limite: number): Promise<ResultatRecherche<Depot>> {
  if (f.type !== '' || f.statut === 'brouillon') return { elements: [], total: 0 };
  const q = f.q.trim();
  const montant = reconnaitreMontant(q);
  const min = montantDepuisUrl(f.min);
  const max = montantDepuisUrl(f.max);
  const statut = f.statut ? STATUT_DEPOT[f.statut as StatutOperation] : undefined;
  const filtreBase = predicatDepots({
    debut: f.debut || undefined,
    fin: f.fin || undefined,
    operateurs: f.operateur ? [f.operateur as Operateur] : undefined,
    statuts: statut ? [statut] : undefined,
  });
  const filtreTexte = q === '' ? null : predicatDepots({ texte: q });
  const elements: Depot[] = [];
  let total = 0;
  await db.depots
    .where('[jour+dateHeure]')
    .between([f.debut || '', ''], [f.fin || BORNE_HAUTE, BORNE_HAUTE], true, true)
    .reverse()
    .filter((d) => {
      if (!filtreBase(d)) return false;
      if (min !== null && d.montantCentimes < min) return false;
      if (max !== null && d.montantCentimes > max) return false;
      if (filtreTexte === null) return true;
      return (montant !== null && d.montantCentimes === montant) || filtreTexte(d);
    })
    .each((d) => {
      total += 1;
      if (elements.length < limite) elements.push(d);
    });
  return { elements, total };
}

/**
 * Découpe `texte` en morceaux dont certains correspondent à `terme` (sans tenir compte des accents
 * ni de la casse). Sert à la mise en évidence sans `dangerouslySetInnerHTML`.
 */
export function decouperSurlignage(texte: string, terme: string): { texte: string; trouve: boolean }[] {
  const cherche = normaliserTexteRecherche(terme.trim());
  if (cherche === '' || texte === '') return [{ texte, trouve: false }];
  // Table de correspondance entre positions normalisées et positions d'origine.
  let normalise = '';
  const origine: number[] = [];
  let i = 0;
  for (const caractere of texte) {
    const n = normaliserTexteRecherche(caractere);
    for (let k = 0; k < n.length; k++) origine.push(i);
    normalise += n;
    i += caractere.length;
  }
  const morceaux: { texte: string; trouve: boolean }[] = [];
  let curseur = 0;
  let pos = normalise.indexOf(cherche);
  while (pos !== -1) {
    const debut = origine[pos] ?? 0;
    const dernier = origine[pos + cherche.length - 1] ?? texte.length - 1;
    const fin = dernier + ((texte.codePointAt(dernier) ?? 0) > 0xffff ? 2 : 1);
    if (debut >= curseur) {
      if (debut > curseur) morceaux.push({ texte: texte.slice(curseur, debut), trouve: false });
      morceaux.push({ texte: texte.slice(debut, fin), trouve: true });
      curseur = fin;
    }
    pos = normalise.indexOf(cherche, pos + cherche.length);
  }
  if (curseur < texte.length) morceaux.push({ texte: texte.slice(curseur), trouve: false });
  return morceaux;
}
