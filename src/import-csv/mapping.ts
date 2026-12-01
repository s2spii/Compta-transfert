/**
 * Étape 5 du pipeline (D-09), première partie : colonnes du fichier → champs de l'application.
 *
 * - `resoudreMapping` traduit le mapping d'un profil (nom de colonne ou index) en index ;
 * - `extraireValeurs` lit les cellules d'une ligne (et applique les valeurs par défaut) ;
 * - `suggererMapping` propose un mapping à partir des en-têtes (synonymes fr/en, sans casse ni accents).
 */
import { CHAMPS_IMPORT, type ChampImport } from '@/domaine/types';
import type { ValeursChamps } from './types';

/** Minuscules, sans accents, toute ponctuation remplacée par un espace : « N° Opération » → « n operation ». */
export function normaliserCle(texte: string): string {
  return texte
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Index d'une colonne désignée par son nom (exact, puis normalisé) ou son index. `null` si absente. */
export function resoudreColonne(cible: string | number, entetes: readonly string[]): number | null {
  if (typeof cible === 'number') return Number.isInteger(cible) && cible >= 0 && cible < entetes.length ? cible : null;
  const exact = entetes.indexOf(cible);
  if (exact >= 0) return exact;
  const cle = normaliserCle(cible);
  if (cle === '') return null;
  const index = entetes.findIndex((e) => normaliserCle(e) === cle);
  return index >= 0 ? index : null;
}

export type IndicesMapping = Partial<Record<ChampImport, number>>;

export interface MappingResolu {
  indices: IndicesMapping;
  /** Colonnes du profil absentes du fichier. */
  introuvables: { champ: ChampImport; colonne: string | number }[];
}

export function resoudreMapping(mapping: Partial<Record<ChampImport, string | number>>, entetes: readonly string[]): MappingResolu {
  const indices: IndicesMapping = {};
  const introuvables: MappingResolu['introuvables'] = [];
  for (const champ of CHAMPS_IMPORT) {
    const colonne = mapping[champ];
    if (colonne === undefined || colonne === '') continue;
    const index = resoudreColonne(colonne, entetes);
    if (index === null) introuvables.push({ champ, colonne });
    else indices[champ] = index;
  }
  return { indices, introuvables };
}

/** Valeurs d'une ligne par champ : cellule nettoyée, sinon valeur par défaut. Les vides sont omis. */
export function extraireValeurs(
  cellules: readonly string[],
  indices: IndicesMapping,
  valeursParDefaut: Partial<Record<ChampImport, string>>,
): ValeursChamps {
  const valeurs: ValeursChamps = {};
  for (const champ of CHAMPS_IMPORT) {
    const index = indices[champ];
    const cellule = index === undefined ? '' : (cellules[index] ?? '').trim();
    const valeur = cellule !== '' ? cellule : (valeursParDefaut[champ]?.trim() ?? '');
    if (valeur !== '') valeurs[champ] = valeur;
  }
  return valeurs;
}

/**
 * Synonymes (déjà normalisés) par champ, du plus sûr au moins sûr.
 * Pour reconnaître un nouvel en-tête, ajoutez-le ici (et un test dans `mapping.test.ts`).
 */
export const SYNONYMES_CHAMPS: Readonly<Record<ChampImport, readonly string[]>> = {
  dateHeure: ['date heure', 'date et heure', 'date heure operation', 'datetime', 'date time', 'horodatage', 'timestamp', 'transaction date time'],
  date: ['date', 'date operation', 'date de l operation', 'date transaction', 'date de transaction', 'transaction date', 'jour', 'date valeur', 'value date', 'date envoi', 'date paiement'],
  heure: ['heure', 'time', 'heure operation', 'heure de l operation', 'transaction time', 'heure transaction'],
  operateur: ['operateur', 'operator', 'reseau', 'network', 'partenaire', 'partner', 'service', 'provider', 'societe'],
  type: [
    'type',
    'sens',
    'nature',
    'type operation',
    'type d operation',
    'type de transaction',
    'transaction type',
    'operation',
    'direction',
    'mouvement',
  ],
  montant: [
    'montant',
    'amount',
    'principal',
    'montant principal',
    'principal amount',
    'montant envoye',
    'montant paye',
    'send amount',
    'amount sent',
    'somme',
    'valeur',
    'montant eur',
  ],
  devise: ['devise', 'currency', 'monnaie', 'ccy', 'code devise', 'currency code'],
  frais: ['frais', 'fee', 'fees', 'montant des frais', 'montant frais', 'frais client', 'frais de transfert', 'transfer fee', 'charges', 'charge'],
  commission: ['commission', 'commission agent', 'agent commission', 'commissions', 'remuneration', 'part agent'],
  reference: [
    'reference',
    'ref',
    'numero',
    'n transaction',
    'numero de transaction',
    'numero transaction',
    'transaction id',
    'id transaction',
    'transaction number',
    'reference number',
    'order number',
    'numero de commande',
    'pin',
    'transaction',
  ],
  mtcn: ['mtcn', 'numero mtcn', 'code mtcn', 'control number', 'numero de controle'],
  client: [
    'client',
    'nom client',
    'nom du client',
    'customer',
    'customer name',
    'expediteur',
    'beneficiaire',
    'sender',
    'sender name',
    'receiver',
    'receiver name',
    'nom',
    'name',
  ],
  commentaire: ['commentaire', 'commentaires', 'comment', 'comments', 'remarque', 'remarques', 'note', 'notes', 'observation', 'observations', 'libelle', 'description'],
  // Un statut (« Payé », « Annulé ») n'est PAS un type d'opération (revue #6) : champ à part, qui
  // sert seulement à écarter les transactions annulées, remboursées ou refusées.
  statut: ['statut', 'status', 'etat', 'state', 'transaction status', 'statut transaction', 'statut de la transaction', 'etat transaction', 'etat de la transaction'],
};

const HEURE_DANS_TEXTE = /\d{1,2}[:h]\d{2}/;

interface Candidat {
  champ: ChampImport;
  colonne: number;
  score: number;
}

function scorer(entete: string, champ: ChampImport): number {
  const cle = normaliserCle(entete);
  if (cle === '') return 0;
  const synonymes = SYNONYMES_CHAMPS[champ];
  let meilleur = 0;
  synonymes.forEach((synonyme, rang) => {
    let score = 0;
    if (cle === synonyme) score = 1000 - rang * 10;
    else if (` ${cle} `.includes(` ${synonyme} `)) score = 500 - rang * 10 - (cle.length - synonyme.length);
    if (score > meilleur) meilleur = score;
  });
  return meilleur;
}

/**
 * Propose un mapping (index de colonne par champ) à partir des en-têtes. Attribution gloutonne
 * par score décroissant : un champ et une colonne ne sont utilisés qu'une fois. Les lignes
 * d'exemple permettent de reconnaître une colonne « Date » qui contient aussi l'heure.
 */
export function suggererMapping(entetes: readonly string[], echantillon: readonly (readonly string[])[] = []): IndicesMapping {
  const candidats: Candidat[] = [];
  entetes.forEach((entete, colonne) => {
    for (const champ of CHAMPS_IMPORT) {
      const score = scorer(entete, champ);
      if (score > 0) candidats.push({ champ, colonne, score });
    }
  });
  candidats.sort((a, b) => b.score - a.score || a.colonne - b.colonne);

  const indices: IndicesMapping = {};
  const colonnesPrises = new Set<number>();
  for (const c of candidats) {
    if (indices[c.champ] !== undefined || colonnesPrises.has(c.colonne)) continue;
    indices[c.champ] = c.colonne;
    colonnesPrises.add(c.colonne);
  }

  const colonneDate = indices.date;
  if (colonneDate !== undefined && indices.heure === undefined && indices.dateHeure === undefined) {
    const valeurs = echantillon.map((l) => l[colonneDate]?.trim() ?? '').filter(Boolean);
    if (valeurs.length > 0 && valeurs.filter((v) => HEURE_DANS_TEXTE.test(v)).length * 2 >= valeurs.length) {
      delete indices.date;
      indices.dateHeure = colonneDate;
    }
  }
  return indices;
}

/**
 * Index des colonnes pour une configuration : mapping du profil, complété par la suggestion pour
 * les colonnes introuvables ; sans mapping, suggestion complète.
 */
export function indicesPourConfiguration(
  configuration: { mapping: Partial<Record<ChampImport, string | number>> },
  entetes: readonly string[],
  echantillon: readonly (readonly string[])[] = [],
): MappingResolu {
  const vide = Object.values(configuration.mapping).every((v) => v === undefined || v === '');
  if (vide) return { indices: suggererMapping(entetes, echantillon), introuvables: [] };
  const resolu = resoudreMapping(configuration.mapping, entetes);
  if (resolu.introuvables.length === 0) return resolu;
  const suggestion = suggererMapping(entetes, echantillon);
  const utilisees = new Set(Object.values(resolu.indices));
  for (const { champ } of resolu.introuvables) {
    const index = suggestion[champ];
    if (index !== undefined && !utilisees.has(index)) {
      resolu.indices[champ] = index;
      utilisees.add(index);
    }
  }
  return resolu;
}

/** Mapping à enregistrer dans un profil : noms de colonnes avec en-tête, index sinon. */
export function mappingPourProfil(indices: IndicesMapping, entetes: readonly string[], aEntete: boolean): Partial<Record<ChampImport, string | number>> {
  const mapping: Partial<Record<ChampImport, string | number>> = {};
  for (const champ of CHAMPS_IMPORT) {
    const index = indices[champ];
    if (index === undefined) continue;
    mapping[champ] = aEntete ? (entetes[index] ?? index) : index;
  }
  return mapping;
}
