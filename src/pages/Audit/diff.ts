/**
 * Différences avant / après d'une entrée d'audit, champ par champ, avec des libellés français
 * et des valeurs lisibles (montants formatés, dates fr, opérateurs, statuts).
 */
import { formaterDateHeure, formaterJour, estJourValide } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR, LIBELLES_STATUT_DEPOT, LIBELLES_STATUT_IMPORT, LIBELLES_STATUT_JOURNEE, LIBELLES_STATUT_OPERATION, LIBELLES_TYPE } from '@/domaine/operateurs';

export type TypeDiff = 'ajoute' | 'supprime' | 'modifie' | 'inchange';

export interface LigneDiff {
  chemin: string;
  libelle: string;
  /** Valeur lisible avant (absente si le champ n'existait pas). */
  avant?: string;
  /** Valeur lisible après (absente si le champ a disparu). */
  apres?: string;
  type: TypeDiff;
}

const LIBELLES_CHAMPS: Record<string, string> = {
  id: 'Identifiant',
  dateHeure: 'Date et heure',
  jour: 'Jour',
  operateur: 'Opérateur',
  type: 'Type',
  montantCentimes: 'Montant',
  devise: 'Devise',
  fraisCentimes: 'Frais',
  commissionCentimes: 'Commission',
  reference: 'Référence',
  mtcn: 'MTCN',
  client: 'Client',
  statut: 'Statut',
  motifAnnulation: 'Motif d’annulation',
  commentaire: 'Commentaire',
  importId: 'Lot d’import',
  ligneImport: 'Ligne d’import',
  empreinte: 'Empreinte',
  refNormalisee: 'Référence normalisée',
  repartition: 'Répartition',
  banque: 'Banque',
  compteMasque: 'Compte',
  pieceJointeId: 'Justificatif',
  creeLe: 'Créé le',
  creePar: 'Créé par',
  modifieLe: 'Modifié le',
  modifiePar: 'Modifié par',
  version: 'Version',
  supprimeLe: 'Mis à la corbeille le',
  supprimePar: 'Mis à la corbeille par',
  balancesConstatees: 'Balance constatée',
  clotureeLe: 'Clôturée le',
  clotureePar: 'Clôturée par',
  historique: 'Historique',
  nom: 'Nom',
  nomPoste: 'Nom du poste',
  deviseParDefaut: 'Devise par défaut',
  nomFichier: 'Fichier',
  tailleOctets: 'Taille (octets)',
};

const CHAMPS_DATE_HEURE = new Set(['dateHeure', 'creeLe', 'modifieLe', 'supprimeLe', 'clotureeLe', 'horodatage', 'importeLe', 'le']);
const CHAMPS_TECHNIQUES = new Set(['version', 'modifieLe', 'modifiePar', 'empreinte', 'refNormalisee']);

const LIBELLES_STATUTS: Record<string, string> = {
  ...LIBELLES_STATUT_OPERATION,
  ...LIBELLES_STATUT_DEPOT,
  ...LIBELLES_STATUT_JOURNEE,
  ...LIBELLES_STATUT_IMPORT,
};

type Feuille = string | number | boolean | null | undefined;

const estObjet = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const estFeuille = (x: unknown): x is Feuille => x === null || x === undefined || ['string', 'number', 'boolean'].includes(typeof x);

function dernierChamp(chemin: string): string {
  const segments = chemin.split('.').filter((s) => !/^\d+$/.test(s));
  return segments[segments.length - 1] ?? chemin;
}

function libelleChemin(chemin: string): string {
  return chemin
    .split('.')
    .map((s) => (/^\d+$/.test(s) ? `n° ${Number(s) + 1}` : (LIBELLES_CHAMPS[s] ?? (s in LIBELLES_OPERATEUR ? LIBELLES_OPERATEUR[s as keyof typeof LIBELLES_OPERATEUR] : s))))
    .join(' › ');
}

/** « Western Union 300,00 €, RIA 200,00 € » pour une liste de lignes de répartition. */
function resumerRepartition(valeur: unknown, devise: string): string | null {
  if (!Array.isArray(valeur) || valeur.length === 0) return null;
  const morceaux: string[] = [];
  for (const l of valeur) {
    if (!estObjet(l) || typeof l.operateur !== 'string' || typeof l.montantCentimes !== 'number') return null;
    morceaux.push(`${LIBELLES_OPERATEUR[l.operateur as keyof typeof LIBELLES_OPERATEUR] ?? l.operateur} ${formaterMontant(l.montantCentimes, devise)}`);
  }
  return morceaux.join(', ');
}

/** Valeur lisible d'une feuille selon le nom du champ. */
export function formaterValeurAudit(champ: string, valeur: Feuille, devise = 'EUR'): string {
  if (valeur === null || valeur === undefined || valeur === '') return '—';
  if (typeof valeur === 'boolean') return valeur ? 'Oui' : 'Non';
  if (typeof valeur === 'number') {
    if (champ.endsWith('Centimes') && Number.isSafeInteger(valeur)) return formaterMontant(valeur, devise);
    return String(valeur);
  }
  if (CHAMPS_DATE_HEURE.has(champ) && !Number.isNaN(Date.parse(valeur))) return formaterDateHeure(valeur);
  if (champ === 'jour' && estJourValide(valeur)) return formaterJour(valeur, 'court');
  if (champ === 'operateur' && valeur in LIBELLES_OPERATEUR) return LIBELLES_OPERATEUR[valeur as keyof typeof LIBELLES_OPERATEUR];
  if (champ === 'type' && valeur in LIBELLES_TYPE) return LIBELLES_TYPE[valeur as keyof typeof LIBELLES_TYPE];
  if (champ === 'statut') return LIBELLES_STATUTS[valeur] ?? valeur;
  return valeur;
}

function aplatir(valeur: unknown, chemin: string, sortie: Map<string, Feuille>, devise: string, profondeur = 0): void {
  if (estFeuille(valeur)) {
    sortie.set(chemin, valeur);
    return;
  }
  if (profondeur > 5) {
    sortie.set(chemin, '…');
    return;
  }
  if (Array.isArray(valeur)) {
    const repartition = dernierChamp(chemin) === 'repartition' ? resumerRepartition(valeur, devise) : null;
    if (repartition !== null) {
      sortie.set(chemin, repartition);
      return;
    }
    if (valeur.every(estFeuille)) {
      sortie.set(chemin, valeur.length === 0 ? '' : valeur.map((x) => String(x)).join(', '));
      return;
    }
    valeur.forEach((x, i) => aplatir(x, `${chemin}.${i}`, sortie, devise, profondeur + 1));
    return;
  }
  if (estObjet(valeur)) {
    for (const [cle, x] of Object.entries(valeur)) {
      if (cle === 'contenu') continue; // Blob de pièce jointe
      aplatir(x, chemin === '' ? cle : `${chemin}.${cle}`, sortie, devise, profondeur + 1);
    }
  }
}

function deviseDe(...objets: unknown[]): string {
  for (const o of objets) if (estObjet(o) && typeof o.devise === 'string') return o.devise;
  return 'EUR';
}

/**
 * Compare deux états (avant / après). Création : tous les champs « ajoutés » ; suppression
 * définitive : tous « supprimés ». Les champs techniques (version, empreinte…) sont placés en
 * dernier et marqués inchangés quand seuls eux varient.
 */
export function calculerDiff(avant: unknown, apres: unknown): LigneDiff[] {
  const devise = deviseDe(apres, avant);
  const a = new Map<string, Feuille>();
  const b = new Map<string, Feuille>();
  if (avant !== undefined && avant !== null) aplatir(avant, '', a, devise);
  if (apres !== undefined && apres !== null) aplatir(apres, '', b, devise);
  // Un état « feuille » seul (valeur sans objet) : clé vide ignorée.
  const chemins = [...new Set([...a.keys(), ...b.keys()])].filter((c) => c !== '');
  const lignes: LigneDiff[] = [];
  for (const chemin of chemins) {
    const champ = dernierChamp(chemin);
    const existeAvant = a.has(chemin);
    const existeApres = b.has(chemin);
    const va = a.get(chemin);
    const vb = b.get(chemin);
    const vide = (x: Feuille) => x === null || x === undefined || x === '';
    if (existeAvant && existeApres && (va === vb || (vide(va) && vide(vb)))) {
      lignes.push({ chemin, libelle: libelleChemin(chemin), avant: formaterValeurAudit(champ, va, devise), apres: formaterValeurAudit(champ, vb, devise), type: 'inchange' });
      continue;
    }
    const type: TypeDiff = !existeAvant || vide(va) ? 'ajoute' : !existeApres || vide(vb) ? 'supprime' : 'modifie';
    const ligne: LigneDiff = { chemin, libelle: libelleChemin(chemin), type };
    if (existeAvant) ligne.avant = formaterValeurAudit(champ, va, devise);
    if (existeApres) ligne.apres = formaterValeurAudit(champ, vb, devise);
    lignes.push(ligne);
  }
  const poids = (l: LigneDiff) => (CHAMPS_TECHNIQUES.has(dernierChamp(l.chemin)) || dernierChamp(l.chemin) === 'id' ? 1 : 0);
  return lignes.sort((x, y) => poids(x) - poids(y));
}

/** Lignes réellement différentes (hors « inchangé »). */
export const lignesModifiees = (diff: readonly LigneDiff[]): LigneDiff[] => diff.filter((l) => l.type !== 'inchange');

/** Champs techniques (version, dates de modification, empreinte, identifiant) : repliés par défaut. */
export const estLigneTechnique = (l: LigneDiff): boolean => CHAMPS_TECHNIQUES.has(dernierChamp(l.chemin)) || dernierChamp(l.chemin) === 'id';
