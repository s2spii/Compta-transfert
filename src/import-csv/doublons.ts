/**
 * Étape 7 du pipeline (D-08, D-09) : doublons d'une ligne importée.
 *
 * - par rapport à la BASE (opérations déjà enregistrées, brouillons compris) ;
 * - dans le FICHIER lui-même (lignes précédentes retenues pour l'import).
 *
 * Le jugement est celui du domaine (`detecterDoublons`) ; ce module ajoute des index (par référence
 * normalisée et par opérateur/type/montant) pour rester rapide sur des fichiers de 10 000 lignes.
 * Fort ⇒ ignoré par défaut (forçable) ; probable ⇒ importé en brouillon avec avertissement, MARQUÉ
 * (`Operation.doublonPotentielDe`) et jamais validé en masse avec son lot (DECISIONS.md D-17).
 *
 * Revue #1 : une ligne STRICTEMENT IDENTIQUE à une opération déjà enregistrée (même opérateur, type,
 * montant, même minute, sans MTCN, référence ni client contradictoires) est un doublon CERTAIN même
 * sans MTCN : c'est le cas d'un fichier corrigé réimporté.
 */
import { formaterDateHeure } from '@/domaine/dates';
import { detecterDoublons, normaliserReference, referenceDoublon, type CandidatDoublon, type NiveauDoublon } from '@/domaine/doublons';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_TYPE } from '@/domaine/operateurs';
import { normaliserTexteRecherche } from '@/domaine/texte';
import type { Operateur, Operation, Parametres, TypeOperation } from '@/domaine/types';

/** Ligne du fichier prête à être comparée. */
export interface CandidatImport {
  numero: number;
  operateur: Operateur;
  type: TypeOperation;
  montantCentimes: number;
  dateHeure: string;
  mtcn?: string | undefined;
  reference?: string | undefined;
  client?: string | undefined;
}

export interface ResultatDoublonLigne {
  niveau: NiveauDoublon;
  /** Origine du doublon le plus grave. */
  source: 'base' | 'fichier';
  /** Opérations enregistrées en cause (niveau le plus grave). */
  operations: Operation[];
  /** Lignes du fichier en cause (niveau le plus grave). */
  lignes: number[];
  message: string;
}

type Comparable = CandidatDoublon & Pick<Operation, 'id' | 'statut' | 'supprimeLe'>;

interface LigneIndexee extends Comparable {
  numero: number;
}

/** Index par référence normalisée et par opérateur/type/montant. */
class Index<T extends Comparable> {
  private readonly parReference = new Map<string, T[]>();
  private readonly parMontant = new Map<string, T[]>();

  ajouter(op: T): void {
    const ref = referenceDoublon(op);
    if (ref !== '') ajouterA(this.parReference, `${op.operateur}|${ref}`, op);
    ajouterA(this.parMontant, `${op.operateur}|${op.type}|${op.montantCentimes}`, op);
  }

  candidats(c: CandidatDoublon): T[] {
    const ref = referenceDoublon(c);
    const parRef = ref !== '' ? (this.parReference.get(`${c.operateur}|${ref}`) ?? []) : [];
    const parMontant = this.parMontant.get(`${c.operateur}|${c.type}|${c.montantCentimes}`) ?? [];
    if (parRef.length === 0) return parMontant;
    if (parMontant.length === 0) return parRef;
    return [...new Set([...parRef, ...parMontant])];
  }
}

function ajouterA<T>(carte: Map<string, T[]>, cle: string, valeur: T): void {
  const liste = carte.get(cle);
  if (liste) liste.push(valeur);
  else carte.set(cle, [valeur]);
}

const GRAVITE: Record<NiveauDoublon, number> = { fort: 2, probable: 1 };

const minute = (iso: string) => Math.floor(new Date(iso).getTime() / 60_000);
const texteNormalise = (t: string | undefined) => (t ? normaliserTexteRecherche(t).replace(/\s+/g, ' ').trim() : '');

/**
 * Ligne strictement identique à une opération : même minute, et ni MTCN/référence ni client qui se
 * contredisent (l'opérateur, le type et le montant sont déjà égaux pour un doublon probable).
 */
function estIdentique(c: CandidatImport, op: Operation): boolean {
  if (minute(c.dateHeure) !== minute(op.dateHeure)) return false;
  if (referenceDoublon(c) !== referenceDoublon(op)) return false;
  const [a, b] = [texteNormalise(c.client), texteNormalise(op.client)];
  return a === '' || b === '' || a === b;
}

function nomReference(c: CandidatImport): string {
  return normaliserReference(c.mtcn) !== '' ? 'MTCN' : 'référence';
}

function decrireOperation(op: Operation): string {
  return `${formaterDateHeure(op.dateHeure)}, ${LIBELLES_TYPE[op.type].toLowerCase()} de ${formaterMontant(op.montantCentimes, op.devise)}`;
}

/** Détecte les doublons des lignes d'un import, au fil de l'eau. */
export class DetecteurDoublons {
  private readonly base = new Index<Operation>();
  private readonly fichier = new Index<LigneIndexee>();
  private readonly fenetreMinutes: number;
  private readonly parametres: Pick<Parametres, 'fenetreDoublonMinutes'>;

  constructor(existantes: readonly Operation[], parametres: Pick<Parametres, 'fenetreDoublonMinutes'>) {
    this.parametres = parametres;
    this.fenetreMinutes = parametres.fenetreDoublonMinutes;
    for (const op of existantes) {
      if (op.supprimeLe === null && op.statut !== 'annulee') this.base.ajouter(op);
    }
  }

  /** Doublon le plus grave d'une ligne (base, puis fichier), ou `null`. */
  verifier(c: CandidatImport): ResultatDoublonLigne | null {
    const enBase = detecterDoublons(c, this.base.candidats(c), this.parametres);
    const dansFichier = detecterDoublons(c, this.fichier.candidats(c), this.parametres);
    const identiques = enBase.niveau === 'probable' ? enBase.probables.filter((op) => estIdentique(c, op)) : [];
    if (identiques.length > 0) {
      const operations = identiques.toSorted((a, b) => a.dateHeure.localeCompare(b.dateHeure));
      return {
        niveau: 'fort',
        source: 'base',
        operations,
        lignes: [],
        message: `Doublon certain : ligne identique à une opération déjà enregistrée (${decrireOperation(operations[0]!)}) : même opérateur, type, montant, date et heure.`,
      };
    }
    const graviteBase = enBase.niveau ? GRAVITE[enBase.niveau] : 0;
    const graviteFichier = dansFichier.niveau ? GRAVITE[dansFichier.niveau] : 0;
    if (graviteBase === 0 && graviteFichier === 0) return null;

    if (graviteBase >= graviteFichier) {
      const niveau = enBase.niveau!;
      const operations = (niveau === 'fort' ? enBase.forts : enBase.probables).toSorted((a, b) => a.dateHeure.localeCompare(b.dateHeure));
      const premiere = operations[0]!;
      const message =
        niveau === 'fort'
          ? `Doublon certain : même ${nomReference(c)} qu’une opération déjà enregistrée (${decrireOperation(premiere)}).`
          : `Doublon probable : même montant et même type qu’une opération déjà enregistrée le ${formaterDateHeure(premiere.dateHeure)} (moins de ${this.fenetreMinutes} min d’écart).`;
      return { niveau, source: 'base', operations, lignes: [], message };
    }

    const niveau = dansFichier.niveau!;
    const lignes = (niveau === 'fort' ? dansFichier.forts : dansFichier.probables).map((l) => l.numero).sort((a, b) => a - b);
    const message =
      niveau === 'fort'
        ? `Doublon certain : même ${nomReference(c)} que la ligne ${lignes[0]} du fichier.`
        : `Doublon probable : même montant et même type que la ligne ${lignes[0]}, à moins de ${this.fenetreMinutes} min d’écart.`;
    return { niveau, source: 'fichier', operations: [], lignes, message };
  }

  /** Retient une ligne qui sera importée : les lignes suivantes y seront comparées. */
  enregistrer(c: CandidatImport): void {
    this.fichier.ajouter({ ...c, id: `ligne:${c.numero}`, statut: 'brouillon', supprimeLe: null });
  }
}
