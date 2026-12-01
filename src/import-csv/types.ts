/**
 * Types partagés du moteur d'import CSV (D-09).
 *
 * Le pipeline est une suite d'étapes pures :
 * octets → décodage → séparateur → tableau CSV → mapping → conversion → règles → doublons → analyse.
 * Seul `importeur.ts` touche la base (via les repositories de `src/donnees/`).
 */
import type { Jour } from '@/domaine/dates';
import type { ChampImport, Operateur, Parametres, ProfilImport, TypeOperation } from '@/domaine/types';

/**
 * Réglages d'un import : tout ce qu'un profil décrit, sans son identité (nom, dates).
 * Un `ProfilImport` est directement utilisable comme configuration.
 */
export type ConfigurationImport = Pick<
  ProfilImport,
  | 'operateur'
  | 'encodage'
  | 'separateur'
  | 'lignesAIgnorer'
  | 'aEntete'
  | 'mapping'
  | 'formatDate'
  | 'separateurDecimal'
  | 'valeursType'
  | 'typeSelonSigne'
  | 'valeursOperateur'
  | 'valeursParDefaut'
>;

/** Valeurs textuelles d'une ligne, rangées par champ de l'application. */
export type ValeursChamps = Partial<Record<ChampImport, string>>;

/**
 * Ligne après conversion : chaque champ est soit converti, soit absent. Les échecs de conversion
 * sont décrits dans `erreurs` (exploités par les règles de validation).
 */
export interface LigneConvertie {
  /** Horodatage ISO UTC. */
  dateHeure?: string | undefined;
  operateur?: Operateur | undefined;
  type?: TypeOperation | undefined;
  /** Montant converti (peut être négatif ou nul : les règles le signalent). */
  montantCentimes?: number | undefined;
  /** Code ISO 4217 en majuscules. */
  devise?: string | undefined;
  fraisCentimes?: number | undefined;
  commissionCentimes?: number | undefined;
  reference?: string | undefined;
  mtcn?: string | undefined;
  client?: string | undefined;
  commentaire?: string | undefined;
}

/** Champs de `LigneConvertie` (cibles des erreurs de conversion et des corrections). */
export type ChampConverti = keyof LigneConvertie;

export interface LigneATraiter {
  /** Numéro de ligne dans le fichier (1 = première ligne physique). */
  numero: number;
  /** Cellules brutes. */
  cellules: readonly string[];
  /** Nombre de colonnes attendu (en-tête ou première ligne). */
  nombreColonnesAttendu: number;
  /** Valeurs lues dans les cellules des colonnes choisies (sans valeurs par défaut). */
  valeursLues: ValeursChamps;
  /** Valeurs extraites selon le mapping (cellule vide ⇒ valeur par défaut éventuelle). */
  valeurs: ValeursChamps;
  /** Résultat de la conversion. */
  convertie: LigneConvertie;
  /** Messages d'échec de conversion, par champ converti. */
  erreurs: Partial<Record<ChampConverti, string>>;
  /** Conversions réussies mais douteuses (ex. type contredit par le signe du montant). */
  avertissements?: Partial<Record<ChampConverti, string>> | undefined;
}

/** Correction proposée pour un problème : un libellé, et si possible des modifications applicables. */
export interface Correction {
  libelle: string;
  /** Valeurs à appliquer à la ligne convertie pour corriger le problème (bouton « Appliquer »). */
  modifications?: Partial<LigneConvertie>;
}

export type NiveauProbleme = 'erreur' | 'avertissement';

export interface ProblemeLigne {
  /** Code de la règle qui a détecté le problème. */
  code: string;
  niveau: NiveauProbleme;
  message: string;
  champ?: ChampConverti | undefined;
  correction?: Correction | undefined;
  /** La ligne doit être ignorée (ex. ligne vide) plutôt que signalée en erreur. */
  ignorer?: boolean | undefined;
}

/** Contexte fourni aux règles de validation. */
export interface ContexteValidation {
  maintenant: Date;
  parametres: Pick<Parametres, 'deviseParDefaut' | 'seuilMontantInhabituelCentimes'>;
  /** Jours clôturés parmi ceux du fichier. */
  joursClotures: ReadonlySet<Jour>;
}
