/**
 * Détection des doublons (D-08).
 *
 * - **Fort** : même opérateur + même MTCN (à défaut même référence), normalisés.
 * - **Probable** : même opérateur, même type, même montant, horodatages à ≤ `fenetreDoublonMinutes`.
 * Les opérations supprimées (corbeille) ou annulées ne sont jamais considérées comme doublons ;
 * les brouillons le sont (un import peut dupliquer une saisie).
 */
import type { Jour, Operateur, Operation, Parametres, TypeOperation } from './types';

export type NiveauDoublon = 'fort' | 'probable';

const CARACTERES_IGNORES = /[\s\u00a0\u202f\u2009\-\u2010\u2011\u2012\u2013\u2014\u2015]/g;

/** Majuscules, sans espaces ni tirets : « ab-12 34 » → « AB1234 ». */
export function normaliserReference(reference: string | null | undefined): string {
  if (!reference) return '';
  return reference.replace(CARACTERES_IGNORES, '').toUpperCase();
}

/** Clé de doublon fort : MTCN normalisé, à défaut référence normalisée, sinon chaîne vide. */
export function referenceDoublon(op: { mtcn?: string | undefined; reference?: string | undefined }): string {
  return normaliserReference(op.mtcn) || normaliserReference(op.reference);
}

/** `operateur|type|montantCentimes|jour|refNormalisee`. */
export function empreinteOperation(op: {
  operateur: Operateur;
  type: TypeOperation;
  montantCentimes: number;
  jour: Jour;
  mtcn?: string | undefined;
  reference?: string | undefined;
}): string {
  return `${op.operateur}|${op.type}|${op.montantCentimes}|${op.jour}|${referenceDoublon(op)}`;
}

/** Champs nécessaires à la comparaison. `id` absent pour une saisie pas encore enregistrée. */
export type CandidatDoublon = Pick<Operation, 'operateur' | 'type' | 'montantCentimes' | 'dateHeure'> & {
  id?: string | undefined;
  mtcn?: string | undefined;
  reference?: string | undefined;
};

type OperationComparable = CandidatDoublon & Pick<Operation, 'id' | 'statut' | 'supprimeLe'>;

export interface ResultatDoublons<T> {
  /** Niveau le plus grave trouvé, ou `null`. */
  niveau: NiveauDoublon | null;
  forts: T[];
  probables: T[];
}

function estEligible(op: Pick<Operation, 'statut' | 'supprimeLe'>): boolean {
  return op.supprimeLe === null && op.statut !== 'annulee';
}

function fenetreMs(parametres: Pick<Parametres, 'fenetreDoublonMinutes'>): number {
  return parametres.fenetreDoublonMinutes * 60_000;
}

/** Compare une opération (saisie ou importée) aux opérations existantes. */
export function detecterDoublons<T extends OperationComparable>(
  candidate: CandidatDoublon,
  existantes: readonly T[],
  parametres: Pick<Parametres, 'fenetreDoublonMinutes'>,
): ResultatDoublons<T> {
  const cle = referenceDoublon(candidate);
  const instant = new Date(candidate.dateHeure).getTime();
  const fenetre = fenetreMs(parametres);
  const forts: T[] = [];
  const probables: T[] = [];

  for (const op of existantes) {
    if (op.id === candidate.id || !estEligible(op) || op.operateur !== candidate.operateur) continue;
    if (cle !== '' && referenceDoublon(op) === cle) {
      forts.push(op);
    } else if (
      op.type === candidate.type &&
      op.montantCentimes === candidate.montantCentimes &&
      Math.abs(new Date(op.dateHeure).getTime() - instant) <= fenetre
    ) {
      probables.push(op);
    }
  }
  const niveau: NiveauDoublon | null = forts.length > 0 ? 'fort' : probables.length > 0 ? 'probable' : null;
  return { niveau, forts, probables };
}

export interface PaireDoublons {
  niveau: NiveauDoublon;
  /** Identifiants des deux opérations, dans l'ordre chronologique. */
  ids: [string, string];
}

/**
 * Recherche toutes les paires de doublons dans un ensemble d'opérations (alertes).
 * Complexité O(n log n) : regroupement par clé puis fenêtre glissante.
 */
export function trouverPairesDoublons(
  operations: readonly OperationComparable[],
  parametres: Pick<Parametres, 'fenetreDoublonMinutes'>,
): PaireDoublons[] {
  const eligibles = operations
    .filter(estEligible)
    .map((op) => ({ op, t: new Date(op.dateHeure).getTime(), cle: referenceDoublon(op) }))
    .sort((a, b) => a.t - b.t || a.op.id.localeCompare(b.op.id));

  const forts: (PaireDoublons & { t: number })[] = [];
  const dejaFortes = new Set<string>();
  const parReference = new Map<string, typeof eligibles>();
  for (const e of eligibles) {
    if (e.cle === '') continue;
    const k = `${e.op.operateur}|${e.cle}`;
    const groupe = parReference.get(k);
    if (groupe) groupe.push(e);
    else parReference.set(k, [e]);
  }
  for (const groupe of parReference.values()) {
    for (let i = 0; i < groupe.length; i++) {
      for (let j = i + 1; j < groupe.length; j++) {
        const a = groupe[i]!;
        const b = groupe[j]!;
        forts.push({ niveau: 'fort', ids: [a.op.id, b.op.id], t: a.t });
        dejaFortes.add(`${a.op.id}|${b.op.id}`);
      }
    }
  }

  const probables: (PaireDoublons & { t: number })[] = [];
  const fenetre = fenetreMs(parametres);
  const parMontant = new Map<string, typeof eligibles>();
  for (const e of eligibles) {
    const k = `${e.op.operateur}|${e.op.type}|${e.op.montantCentimes}`;
    const groupe = parMontant.get(k);
    if (groupe) groupe.push(e);
    else parMontant.set(k, [e]);
  }
  for (const groupe of parMontant.values()) {
    for (let i = 0; i < groupe.length; i++) {
      const a = groupe[i]!;
      for (let j = i + 1; j < groupe.length && groupe[j]!.t - a.t <= fenetre; j++) {
        const b = groupe[j]!;
        if (!dejaFortes.has(`${a.op.id}|${b.op.id}`)) {
          probables.push({ niveau: 'probable', ids: [a.op.id, b.op.id], t: a.t });
        }
      }
    }
  }

  const trier = (x: { t: number; ids: [string, string] }, y: { t: number; ids: [string, string] }) =>
    x.t - y.t || x.ids[0].localeCompare(y.ids[0]) || x.ids[1].localeCompare(y.ids[1]);
  return [...forts.sort(trier), ...probables.sort(trier)].map(({ niveau, ids }) => ({ niveau, ids }));
}
