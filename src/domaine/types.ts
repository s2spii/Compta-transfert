/**
 * Types du modèle de données (DECISIONS.md, D-04).
 *
 * - Montants : entiers en centimes, champs suffixés `…Centimes` (D-03).
 * - Horodatages : ISO 8601 UTC (`toISOString()`), jours : `YYYY-MM-DD` local (voir `dates.ts`).
 * - Les schémas Zod correspondants sont dans `schemas.ts` (vérifiés à la compilation contre ces types).
 */
import type { Jour } from './dates';

export type { Jour } from './dates';

// ─── Énumérations ────────────────────────────────────────────────────────────

export const OPERATEURS = ['WU', 'RIA', 'MG'] as const;
export type Operateur = (typeof OPERATEURS)[number];

export const TYPES_OPERATION = ['ENVOI', 'RECEPTION'] as const;
/** `RECEPTION` = réception / retrait d'argent par le client. */
export type TypeOperation = (typeof TYPES_OPERATION)[number];

export const STATUTS_OPERATION = ['brouillon', 'validee', 'annulee'] as const;
/** Seules les opérations `validee` comptent dans les balances. */
export type StatutOperation = (typeof STATUTS_OPERATION)[number];

export const STATUTS_DEPOT = ['valide', 'annule'] as const;
export type StatutDepot = (typeof STATUTS_DEPOT)[number];

export const STATUTS_JOURNEE = ['ouverte', 'cloturee'] as const;
export type StatutJournee = (typeof STATUTS_JOURNEE)[number];

export const STATUTS_IMPORT = ['brouillon', 'valide', 'annule'] as const;
export type StatutImport = (typeof STATUTS_IMPORT)[number];

export const STATUTS_LIGNE_IMPORT = ['importee', 'ignoree', 'erreur', 'doublon'] as const;
export type StatutLigneImport = (typeof STATUTS_LIGNE_IMPORT)[number];

/** Part des frais intégrée à la balance pour un ENVOI (D-05.5). */
export const MODES_FRAIS = ['aucun', 'frais', 'frais_moins_commission'] as const;
export type ModeFrais = (typeof MODES_FRAIS)[number];

export const ACTIONS_AUDIT = [
  'creation',
  'modification',
  'validation',
  'annulation',
  'suppression',
  'restauration',
  'purge',
  'import',
  'validation_import',
  'annulation_import',
  'export',
  'cloture',
  'reouverture',
  'saisie_constatee',
  'parametres',
  'sauvegarde',
  'restauration_sauvegarde',
  'verrouillage',
  /** Revue K (D-19) : montants figés d'une journée clôturée recalculés (retrait de la démonstration). */
  'refigeage',
  /** Synchronisation : version locale écrasée par une version distante plus récente. */
  'conflit_synchro',
  /** Synchronisation : création de compte, connexion, déconnexion, changement de secrets. */
  'synchronisation',
] as const;
export type ActionAudit = (typeof ACTIONS_AUDIT)[number];

export const ENTITES_AUDIT = ['operation', 'depot', 'journee', 'import', 'profil_import', 'parametres', 'systeme', 'synchronisation'] as const;
export type EntiteAudit = (typeof ENTITES_AUDIT)[number];

/** Entités synchronisables (outbox). */
export const ENTITES_SYNCHRO = [
  'operation',
  'depot',
  'piece_jointe',
  'journee',
  'import',
  'profil_import',
  'audit',
  'parametres',
] as const;
export type EntiteSynchro = (typeof ENTITES_SYNCHRO)[number];

export const ACTIONS_SYNCHRO = ['upsert', 'delete'] as const;
export type ActionSynchro = (typeof ACTIONS_SYNCHRO)[number];

/** Champs cibles d'une colonne CSV (mapping des profils d'import, D-09). */
export const CHAMPS_IMPORT = [
  'dateHeure',
  'date',
  'heure',
  'operateur',
  'type',
  'montant',
  'devise',
  'frais',
  'commission',
  'reference',
  'mtcn',
  'client',
  'commentaire',
  /** Statut de la transaction chez l'opérateur (payée, annulée…) : sert à écarter les annulations. */
  'statut',
] as const;
export type ChampImport = (typeof CHAMPS_IMPORT)[number];

export const ENCODAGES_IMPORT = ['auto', 'utf-8', 'windows-1252', 'iso-8859-1', 'utf-16le'] as const;
export type EncodageImport = (typeof ENCODAGES_IMPORT)[number];

export const SEPARATEURS_IMPORT = ['auto', ',', ';', '\t', '|'] as const;
export type SeparateurImport = (typeof SEPARATEURS_IMPORT)[number];

// ─── Métadonnées communes ───────────────────────────────────────────────────

/** Métadonnées de synchronisation partagées par les enregistrements métier (D-04). */
export interface MetaEnregistrement {
  /** UUID v4 (`crypto.randomUUID()`). */
  id: string;
  creeLe: string;
  modifieLe: string;
  /** Nom du poste (Paramètres › nomPoste). */
  creePar: string;
  modifiePar: string;
  /** Incrémentée à chaque écriture (synchro future, détection de conflits). */
  version: number;
  /** Suppression logique (corbeille). */
  supprimeLe: string | null;
  supprimePar: string | null;
}

// ─── Opération ──────────────────────────────────────────────────────────────

export interface Operation extends MetaEnregistrement {
  /** ISO 8601 UTC. */
  dateHeure: string;
  /** Jour local dérivé de `dateHeure` (indexé). */
  jour: Jour;
  operateur: Operateur;
  type: TypeOperation;
  /** Montant principal hors frais, entier > 0. */
  montantCentimes: number;
  /** Code ISO 4217 (défaut EUR). */
  devise: string;
  /** Frais payés par le client, séparés du principal (≥ 0). */
  fraisCentimes: number;
  /** Part de l'agent si connue (≥ 0). */
  commissionCentimes: number;
  reference?: string | undefined;
  mtcn?: string | undefined;
  client?: string | undefined;
  statut: StatutOperation;
  /** Obligatoire si `statut = 'annulee'`. */
  motifAnnulation?: string | undefined;
  commentaire?: string | undefined;
  importId?: string | undefined;
  ligneImport?: number | undefined;
  /**
   * Ajout D-17 : identifiant de l'opération dont celle-ci est peut-être le doublon (marque posée à
   * l'import ou à la validation d'un lot). Une opération marquée n'est jamais validée en masse avec
   * son lot : elle reste en brouillon jusqu'à une validation individuelle ou explicite.
   */
  doublonPotentielDe?: string | undefined;
  /** Ajout D-19 : opération créée par les données de démonstration (retirables d'un bloc). */
  demo?: true | undefined;
  /** `operateur|type|montantCentimes|jour|refNormalisee` (D-08). */
  empreinte: string;
  /**
   * Ajout au modèle D-04 (dérivé, recalculé à chaque écriture) : MTCN normalisé, à défaut
   * référence normalisée, sinon chaîne vide. Indexé pour la détection rapide des doublons forts.
   */
  refNormalisee: string;
}

// ─── Dépôt en banque ────────────────────────────────────────────────────────

export interface LigneRepartition {
  operateur: Operateur;
  montantCentimes: number;
}

export interface Depot extends MetaEnregistrement {
  dateHeure: string;
  jour: Jour;
  montantCentimes: number;
  devise: string;
  /** Somme = `montantCentimes`, au moins une ligne, un opérateur au plus une fois. */
  repartition: LigneRepartition[];
  reference?: string | undefined;
  banque?: string | undefined;
  /** Uniquement les 4 derniers caractères, ex. `•••• 1234` (D-12). */
  compteMasque?: string | undefined;
  commentaire?: string | undefined;
  pieceJointeId?: string | undefined;
  statut: StatutDepot;
  motifAnnulation?: string | undefined;
  /** Ajout D-19 : dépôt créé par les données de démonstration (retirables d'un bloc). */
  demo?: true | undefined;
}

// ─── Pièce jointe ───────────────────────────────────────────────────────────

export interface PieceJointe {
  id: string;
  nom: string;
  /** Liste blanche `TYPES_MIME_PIECE_JOINTE` (JPEG, PNG, WebP, HEIC/HEIF, PDF). */
  typeMime: string;
  /** ≤ 10 Mo. */
  tailleOctets: number;
  contenu: Blob;
  creeLe: string;
}

// ─── Journée ────────────────────────────────────────────────────────────────

/**
 * `refigeage` (revue K, D-19) : montants figés recalculés sans rouvrir la journée (retrait des
 * données de démonstration) ; l'ancien figeage est conservé dans `figeeAnterieure`.
 */
export type ActionHistoriqueJournee = 'cloture' | 'reouverture' | 'saisie_constatee' | 'refigeage';

export interface EvenementJournee {
  action: ActionHistoriqueJournee;
  le: string;
  par: string;
  justification?: string | undefined;
  /**
   * Réouverture (revue #8, D-19) : montants qui étaient figés par la clôture annulée. La
   * re-clôture fige de nouveaux montants ; l'historique garde ainsi les précédents. Refigeage
   * (revue K) : montants figés remplacés.
   */
  figeeAnterieure?: ClotureFigee | undefined;
}

/** Nombre et total d'un type de mouvement. */
export interface TotauxFiges {
  nombre: number;
  totalCentimes: number;
}

/** Envois figés : totaux, frais, commission et impact sur la balance (principal + part de frais). */
export interface EnvoisFiges {
  nombre: number;
  totalCentimes: number;
  fraisCentimes: number;
  commissionCentimes: number;
  impactBalanceCentimes: number;
}

/** Montants d'une journée (un opérateur, ou le total) figés à la clôture (D-19). */
export interface MontantsFigesJournee {
  ouvertureCentimes: number;
  envois: EnvoisFiges;
  receptions: TotauxFiges;
  depots: TotauxFiges;
  clotureCalculeeCentimes: number;
}

/**
 * Montants figés à la clôture d'une journée (revue #8, D-19) et paramètres de calcul utilisés :
 * une journée clôturée affiche ces montants, quel que soit le recalcul ultérieur de l'historique.
 */
export interface ClotureFigee {
  /** Horodatage du figeage (= `clotureeLe`). */
  le: string;
  /** Devise gérée au moment de la clôture. */
  devise: string;
  fraisDansBalance: Record<Operateur, ModeFrais>;
  depotsReduisentBalance: boolean;
  parOperateur: Record<Operateur, MontantsFigesJournee>;
  global: MontantsFigesJournee;
}

export interface Journee {
  /** Clé primaire. */
  jour: Jour;
  statut: StatutJournee;
  /** Balances constatées en fin de journée (saisie manuelle, optionnelle par opérateur). */
  balancesConstatees: Partial<Record<Operateur, number>>;
  commentaire?: string | undefined;
  clotureeLe?: string | undefined;
  clotureePar?: string | undefined;
  /**
   * Ajout D-19 : montants figés à la clôture (absent pour une journée ouverte, et pour une journée
   * clôturée avant cette version ou restaurée d'une ancienne sauvegarde : elle est alors recalculée).
   */
  figee?: ClotureFigee | undefined;
  /** Ajout D-19 : enregistrement créé par les données de démonstration (retirables d'un bloc). */
  demo?: true | undefined;
  historique: EvenementJournee[];
  modifieLe: string;
  version: number;
}

// ─── Import CSV ─────────────────────────────────────────────────────────────

export interface LigneRapportImport {
  /** Numéro de ligne dans le fichier (1 = première ligne). */
  numero: number;
  statut: StatutLigneImport;
  messages: string[];
  correction?: string | undefined;
}

export interface RapportImport {
  total: number;
  importees: number;
  ignorees: number;
  erreurs: number;
  doublons: number;
  lignes: LigneRapportImport[];
}

export interface ImportLot {
  id: string;
  nomFichier: string;
  tailleOctets: number;
  /** SHA-256 hexadécimal du fichier (détection de réimport). */
  empreinteFichier: string;
  /** Profil utilisé ; `null` pour un mapping ponctuel non enregistré. */
  profilId: string | null;
  importeLe: string;
  poste: string;
  statut: StatutImport;
  rapport: RapportImport;
  modifieLe: string;
  version: number;
}

export interface ProfilImport {
  id: string;
  nom: string;
  description?: string | undefined;
  /** Opérateur fixe, ou `null` si une colonne du fichier le fournit (mapping `operateur`). */
  operateur: Operateur | null;
  encodage: EncodageImport;
  separateur: SeparateurImport;
  /** Lignes à ignorer avant l'en-tête / les données. */
  lignesAIgnorer: number;
  aEntete: boolean;
  /** Champ → nom de colonne (si en-tête) ou index de colonne (0 = première). */
  mapping: Partial<Record<ChampImport, string | number>>;
  /** Format date-fns, ex. `dd/MM/yyyy HH:mm`. */
  formatDate: string;
  separateurDecimal: ',' | '.' | 'auto';
  valeursType: { ENVOI: string[]; RECEPTION: string[] };
  /** Si vrai, un montant négatif signifie RECEPTION (et la valeur absolue est retenue). */
  typeSelonSigne: boolean;
  valeursOperateur?: Partial<Record<Operateur, string[]>> | undefined;
  /** Valeurs utilisées quand la colonne est absente ou vide. */
  valeursParDefaut: Partial<Record<ChampImport, string>>;
  /** Version du format de profil (pas un compteur d'écritures). */
  version: number;
  /** Profil livré avec l'application (gabarit) : non supprimable. */
  predefini?: boolean | undefined;
  creeLe: string;
  modifieLe: string;
}

// ─── Audit & synchro ────────────────────────────────────────────────────────

/** Journal append-only : jamais modifié ni supprimé. */
export interface AuditEntree {
  id: string;
  horodatage: string;
  poste: string;
  action: ActionAudit;
  entite: EntiteAudit;
  entiteId?: string | undefined;
  /** Phrase lisible en français. */
  resume: string;
  avant?: unknown;
  apres?: unknown;
}

export interface OutboxSynchro {
  /** Auto-incrément (absent avant insertion). */
  id?: number;
  entite: EntiteSynchro;
  entiteId: string;
  action: ActionSynchro;
  horodatage: string;
  version: number;
}

// ─── Paramètres ─────────────────────────────────────────────────────────────

export interface PinVerrouillage {
  /** Hachage PBKDF2 encodé (base64). */
  hachage: string;
  /** Sel aléatoire encodé (base64). */
  sel: string;
  iterations: number;
}

export interface ParametresVerrouillage {
  actif: boolean;
  delaiInactiviteMinutes: number;
  /** `null` tant qu'aucun PIN n'est défini. Jamais le PIN en clair (D-12). */
  pin: PinVerrouillage | null;
  tentativesEchouees: number;
  /** Temporisation après échecs répétés (ISO) ; `null` si aucune. */
  bloqueJusquA: string | null;
}

/** Enregistrement unique, clé `'parametres'` (D-06). */
export interface Parametres {
  cle: 'parametres';
  nomPoste: string;
  deviseParDefaut: string;
  fraisDansBalance: Record<Operateur, ModeFrais>;
  depotsReduisentBalance: boolean;
  seuilMontantInhabituelCentimes: number;
  /** Alerte si balance < −seuil. */
  seuilSoldeNegatifCentimes: number;
  toleranceEcartCentimes: number;
  fenetreDoublonMinutes: number;
  verrouillage: ParametresVerrouillage;
  rappelSauvegardeJours: number;
  /** Dernière sauvegarde externe (export JSON/ZIP) ; `null` si jamais. */
  derniereSauvegardeLe: string | null;
  modifieLe: string;
  version: number;
}

// ─── Instantanés (sauvegardes automatiques locales, D-11) ───────────────────

export interface Instantane {
  id: string;
  creeLe: string;
  jour: Jour;
  /** Version du format de sauvegarde. */
  formatVersion: number;
  tailleOctets: number;
  /** Contenu sérialisé (JSON) de la sauvegarde. */
  contenu: string;
}
