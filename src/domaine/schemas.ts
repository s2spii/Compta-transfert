/**
 * Schémas Zod de toutes les entités (D-04) et des saisies.
 *
 * Chaque schéma d'entité est vérifié à la compilation contre l'interface de `types.ts`
 * (types `_Verif…` en bas de fichier) : toute divergence casse `npm run typecheck`.
 *
 * Les messages d'erreur Zod sont en français (`z.config(z.locales.fr())`).
 */
import { z } from 'zod';
import { estJourValide } from './dates';
import { MONTANT_MAX_CENTIMES } from './montants';
import {
  ACTIONS_AUDIT,
  ACTIONS_SYNCHRO,
  CHAMPS_IMPORT,
  ENCODAGES_IMPORT,
  ENTITES_AUDIT,
  ENTITES_SYNCHRO,
  MODES_FRAIS,
  OPERATEURS,
  SEPARATEURS_IMPORT,
  STATUTS_DEPOT,
  STATUTS_IMPORT,
  STATUTS_JOURNEE,
  STATUTS_LIGNE_IMPORT,
  STATUTS_OPERATION,
  TYPES_OPERATION,
  type AuditEntree,
  type Depot,
  type ImportLot,
  type Instantane,
  type Journee,
  type Operation,
  type OutboxSynchro,
  type Parametres,
  type PieceJointe,
  type ProfilImport,
} from './types';

z.config(z.locales.fr());

/** Taille maximale d'une pièce jointe : 10 Mo. */
export const TAILLE_MAX_PIECE_JOINTE_OCTETS = 10 * 1024 * 1024;

/** Longueurs maximales des champs texte libres. */
export const LONGUEUR_MAX = {
  reference: 100,
  client: 200,
  commentaire: 2000,
  motif: 500,
  court: 100,
} as const;

// ─── Briques ────────────────────────────────────────────────────────────────

export const schemaIdentifiant = z.string().min(1).max(100);
export const schemaDateHeure = z.iso.datetime({ offset: true, error: 'Date et heure ISO 8601 attendues' });
export const schemaJour = z.string().refine(estJourValide, { error: 'Jour invalide (format AAAA-MM-JJ attendu)' });
/** Revue #10 : montants bornés à ±`MONTANT_MAX_CENTIMES` (sommes et tris sûrs, aucun débordement). */
const MESSAGE_MONTANT_TROP_GRAND = 'Montant trop grand (999 999 999,99 € au maximum)';
export const schemaCentimes = z
  .int({ error: 'Montant en centimes entier attendu' })
  .min(-MONTANT_MAX_CENTIMES, { error: MESSAGE_MONTANT_TROP_GRAND })
  .max(MONTANT_MAX_CENTIMES, { error: MESSAGE_MONTANT_TROP_GRAND });
export const schemaCentimesPositifs = z
  .int({ error: 'Montant en centimes entier attendu' })
  .positive({ error: 'Le montant doit être strictement positif' })
  .max(MONTANT_MAX_CENTIMES, { error: MESSAGE_MONTANT_TROP_GRAND });
export const schemaCentimesPositifsOuNuls = z
  .int({ error: 'Montant en centimes entier attendu' })
  .nonnegative({ error: 'Le montant ne peut pas être négatif' })
  .max(MONTANT_MAX_CENTIMES, { error: MESSAGE_MONTANT_TROP_GRAND });
export const schemaDevise = z.string().regex(/^[A-Z]{3}$/, { error: 'Code devise ISO 4217 attendu (ex. EUR)' });
export const schemaOperateur = z.enum(OPERATEURS, { error: 'Opérateur inconnu (WU, RIA ou MG attendu)' });
export const schemaTypeOperation = z.enum(TYPES_OPERATION, { error: 'Type inconnu (ENVOI ou RECEPTION attendu)' });
export const schemaCompteMasque = z
  .string()
  .regex(/^•••• [0-9A-Z]{1,4}$/, { error: 'Seuls les 4 derniers caractères du compte peuvent être conservés' });

const texteOptionnel = (max: number) => z.string().max(max).optional();

// ─── Méta ───────────────────────────────────────────────────────────────────

export const schemaMetaEnregistrement = z.object({
  id: schemaIdentifiant,
  creeLe: schemaDateHeure,
  modifieLe: schemaDateHeure,
  creePar: z.string().max(LONGUEUR_MAX.court),
  modifiePar: z.string().max(LONGUEUR_MAX.court),
  version: z.int().nonnegative(),
  supprimeLe: schemaDateHeure.nullable(),
  supprimePar: z.string().max(LONGUEUR_MAX.court).nullable(),
});

// ─── Opération ──────────────────────────────────────────────────────────────

/** Objet sans contrôles croisés (utilisable avec `.pick()`, `.extend()`). */
export const schemaOperationBase = schemaMetaEnregistrement.extend({
  dateHeure: schemaDateHeure,
  jour: schemaJour,
  operateur: schemaOperateur,
  type: schemaTypeOperation,
  montantCentimes: schemaCentimesPositifs,
  devise: schemaDevise,
  fraisCentimes: schemaCentimesPositifsOuNuls,
  commissionCentimes: schemaCentimesPositifsOuNuls,
  reference: texteOptionnel(LONGUEUR_MAX.reference),
  mtcn: texteOptionnel(LONGUEUR_MAX.reference),
  client: texteOptionnel(LONGUEUR_MAX.client),
  statut: z.enum(STATUTS_OPERATION),
  motifAnnulation: texteOptionnel(LONGUEUR_MAX.motif),
  commentaire: texteOptionnel(LONGUEUR_MAX.commentaire),
  importId: schemaIdentifiant.optional(),
  ligneImport: z.int().positive().optional(),
  /** D-17 : doublon potentiel de cette opération (facultatif, compatible avec les sauvegardes v1). */
  doublonPotentielDe: schemaIdentifiant.optional(),
  /** D-19 : marque des données de démonstration (facultative, compatible v1). */
  demo: z.literal(true).optional(),
  empreinte: z.string(),
  refNormalisee: z.string(),
});

function verifierMotif(
  valeur: { statut: string; motifAnnulation?: string | undefined },
  statutAnnule: string,
  ctx: z.RefinementCtx,
): void {
  if (valeur.statut === statutAnnule && !valeur.motifAnnulation?.trim()) {
    ctx.addIssue({ code: 'custom', message: "Le motif d'annulation est obligatoire", path: ['motifAnnulation'] });
  }
}

export const schemaOperation = schemaOperationBase.superRefine((op, ctx) => verifierMotif(op, 'annulee', ctx));

/**
 * Saisie d'une opération (formulaire, import) : ce que fournit l'utilisateur.
 * Les champs dérivés (`jour`, `empreinte`, méta…) sont calculés par le repository.
 */
export const schemaSaisieOperation = z.object({
  dateHeure: schemaDateHeure,
  operateur: schemaOperateur,
  type: schemaTypeOperation,
  montantCentimes: schemaCentimesPositifs,
  devise: schemaDevise.optional(),
  fraisCentimes: schemaCentimesPositifsOuNuls.optional(),
  commissionCentimes: schemaCentimesPositifsOuNuls.optional(),
  reference: texteOptionnel(LONGUEUR_MAX.reference),
  mtcn: texteOptionnel(LONGUEUR_MAX.reference),
  client: texteOptionnel(LONGUEUR_MAX.client),
  commentaire: texteOptionnel(LONGUEUR_MAX.commentaire),
  /** `validee` par défaut ; `brouillon` pour une saisie à confirmer. */
  statut: z.enum(['brouillon', 'validee']).optional(),
  importId: schemaIdentifiant.optional(),
  ligneImport: z.int().positive().optional(),
});
export type SaisieOperation = z.input<typeof schemaSaisieOperation>;

// ─── Dépôt ──────────────────────────────────────────────────────────────────

export const schemaLigneRepartition = z.object({
  operateur: schemaOperateur,
  montantCentimes: schemaCentimesPositifs,
});

function verifierRepartition(
  depot: { montantCentimes: number; repartition: readonly { operateur: string; montantCentimes: number }[] },
  ctx: z.RefinementCtx,
): void {
  const somme = depot.repartition.reduce((s, l) => s + l.montantCentimes, 0);
  if (somme !== depot.montantCentimes) {
    ctx.addIssue({
      code: 'custom',
      message: 'La somme de la répartition doit être égale au montant du dépôt',
      path: ['repartition'],
    });
  }
  const operateurs = new Set(depot.repartition.map((l) => l.operateur));
  if (operateurs.size !== depot.repartition.length) {
    ctx.addIssue({
      code: 'custom',
      message: 'Un opérateur ne peut apparaître qu’une fois dans la répartition',
      path: ['repartition'],
    });
  }
}

const champsDepot = {
  dateHeure: schemaDateHeure,
  montantCentimes: schemaCentimesPositifs,
  repartition: z.array(schemaLigneRepartition).min(1, { error: 'La répartition doit comporter au moins une ligne' }),
  reference: texteOptionnel(LONGUEUR_MAX.reference),
  banque: texteOptionnel(LONGUEUR_MAX.court),
  compteMasque: schemaCompteMasque.optional(),
  commentaire: texteOptionnel(LONGUEUR_MAX.commentaire),
  pieceJointeId: schemaIdentifiant.optional(),
};

export const schemaDepotBase = schemaMetaEnregistrement.extend({
  ...champsDepot,
  jour: schemaJour,
  devise: schemaDevise,
  statut: z.enum(STATUTS_DEPOT),
  motifAnnulation: texteOptionnel(LONGUEUR_MAX.motif),
  /** D-19 : marque des données de démonstration (facultative, compatible v1). */
  demo: z.literal(true).optional(),
});

export const schemaDepot = schemaDepotBase.superRefine((d, ctx) => {
  verifierRepartition(d, ctx);
  verifierMotif(d, 'annule', ctx);
});

/** Champs de saisie d'un dépôt, sans contrôle croisé (utilisable avec `.partial()`). */
export const schemaSaisieDepotChamps = z.object({ ...champsDepot, devise: schemaDevise.optional() });

/** Saisie d'un dépôt. `compteMasque` doit déjà être masqué (voir `masquerCompte`). */
export const schemaSaisieDepot = schemaSaisieDepotChamps.superRefine((d, ctx) => verifierRepartition(d, ctx));
export type SaisieDepot = z.input<typeof schemaSaisieDepot>;

// ─── Pièce jointe ───────────────────────────────────────────────────────────

/**
 * Revue #17 : liste blanche des types de justificatifs. Un SVG (ou tout autre type) ouvert
 * depuis une URL `blob:` s'exécuterait dans l'origine de l'application : refusé partout (saisie,
 * schéma, restauration).
 */
export const TYPES_MIME_PIECE_JOINTE = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'] as const;
/** Images affichables en aperçu (`<img>`) par les navigateurs courants. */
export const TYPES_MIME_APERCU = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MESSAGE_TYPE_PIECE_JOINTE = 'Seules les photos (JPEG, PNG, WebP, HEIC) et les PDF sont acceptés';

export function estTypeMimeAutorise(typeMime: string): boolean {
  return (TYPES_MIME_PIECE_JOINTE as readonly string[]).includes(typeMime);
}

/**
 * Revue K (D-16) : type d'un justificatif hors liste blanche hérité d'une version antérieure
 * (GIF, BMP, AVIF, TIFF… joints avant D-19) et retrouvé dans une sauvegarde. À la restauration,
 * il est RETYPÉ ainsi : conservé, téléchargeable, mais jamais affiché ni ouvert. Jamais accepté à
 * la saisie (`schemaNouvellePieceJointe`).
 */
export const TYPE_MIME_TELECHARGEMENT_SEUL = 'application/octet-stream';

/** Types acceptés EN BASE : la liste blanche, plus le type « téléchargement seul ». */
export function estTypeMimeStockable(typeMime: string): boolean {
  return estTypeMimeAutorise(typeMime) || typeMime === TYPE_MIME_TELECHARGEMENT_SEUL;
}

/** Pièce jointe telle qu'enregistrée (base, restauration). */
export const schemaPieceJointe = z.object({
  id: schemaIdentifiant,
  nom: z.string().min(1).max(255),
  typeMime: z.string().refine(estTypeMimeStockable, { error: MESSAGE_TYPE_PIECE_JOINTE }),
  tailleOctets: z
    .int()
    .nonnegative()
    .max(TAILLE_MAX_PIECE_JOINTE_OCTETS, { error: 'La pièce jointe dépasse 10 Mo' }),
  contenu: z.instanceof(Blob),
  creeLe: schemaDateHeure,
});

/** Nouveau justificatif (saisie) : liste blanche stricte, jamais « téléchargement seul ». */
export const schemaNouvellePieceJointe = schemaPieceJointe.refine((p) => estTypeMimeAutorise(p.typeMime), {
  error: MESSAGE_TYPE_PIECE_JOINTE,
  path: ['typeMime'],
});

// ─── Journée ────────────────────────────────────────────────────────────────

const schemaTotauxFiges = z.object({ nombre: z.int().nonnegative(), totalCentimes: z.int() });

/** Montants cumulés (ouverture, clôture) : entiers sûrs, sans la borne d'un montant unitaire. */
export const schemaMontantsFigesJournee = z.object({
  ouvertureCentimes: z.int(),
  envois: schemaTotauxFiges.extend({ fraisCentimes: z.int(), commissionCentimes: z.int(), impactBalanceCentimes: z.int() }),
  receptions: schemaTotauxFiges,
  depots: schemaTotauxFiges,
  clotureCalculeeCentimes: z.int(),
});

/** D-19 : montants figés à la clôture (facultatif : absent des journées antérieures et des sauvegardes v1). */
export const schemaClotureFigee = z.object({
  le: schemaDateHeure,
  devise: schemaDevise,
  fraisDansBalance: z.record(schemaOperateur, z.enum(MODES_FRAIS)),
  depotsReduisentBalance: z.boolean(),
  parOperateur: z.record(schemaOperateur, schemaMontantsFigesJournee),
  global: schemaMontantsFigesJournee,
});

export const schemaEvenementJournee = z.object({
  action: z.enum(['cloture', 'reouverture', 'saisie_constatee', 'refigeage']),
  le: schemaDateHeure,
  par: z.string().max(LONGUEUR_MAX.court),
  justification: texteOptionnel(LONGUEUR_MAX.motif),
  figeeAnterieure: schemaClotureFigee.optional(),
});

export const schemaJournee = z.object({
  jour: schemaJour,
  statut: z.enum(STATUTS_JOURNEE),
  balancesConstatees: z.partialRecord(schemaOperateur, schemaCentimes),
  commentaire: texteOptionnel(LONGUEUR_MAX.commentaire),
  clotureeLe: schemaDateHeure.optional(),
  clotureePar: z.string().max(LONGUEUR_MAX.court).optional(),
  figee: schemaClotureFigee.optional(),
  demo: z.literal(true).optional(),
  historique: z.array(schemaEvenementJournee),
  modifieLe: schemaDateHeure,
  version: z.int().nonnegative(),
});

// ─── Import ─────────────────────────────────────────────────────────────────

export const schemaLigneRapportImport = z.object({
  numero: z.int().nonnegative(),
  statut: z.enum(STATUTS_LIGNE_IMPORT),
  messages: z.array(z.string()),
  correction: z.string().optional(),
});

export const schemaRapportImport = z.object({
  total: z.int().nonnegative(),
  importees: z.int().nonnegative(),
  ignorees: z.int().nonnegative(),
  erreurs: z.int().nonnegative(),
  doublons: z.int().nonnegative(),
  lignes: z.array(schemaLigneRapportImport),
});

export const schemaImportLot = z.object({
  id: schemaIdentifiant,
  nomFichier: z.string().min(1).max(255),
  tailleOctets: z.int().nonnegative(),
  empreinteFichier: z.string().regex(/^[0-9a-f]{64}$/, { error: 'Empreinte SHA-256 hexadécimale attendue' }),
  profilId: schemaIdentifiant.nullable(),
  importeLe: schemaDateHeure,
  poste: z.string().max(LONGUEUR_MAX.court),
  statut: z.enum(STATUTS_IMPORT),
  rapport: schemaRapportImport,
  modifieLe: schemaDateHeure,
  version: z.int().nonnegative(),
});

export const schemaProfilImport = z.object({
  id: schemaIdentifiant,
  nom: z.string().trim().min(1, { error: 'Le nom du profil est obligatoire' }).max(LONGUEUR_MAX.court),
  description: texteOptionnel(LONGUEUR_MAX.commentaire),
  operateur: schemaOperateur.nullable(),
  encodage: z.enum(ENCODAGES_IMPORT),
  separateur: z.enum(SEPARATEURS_IMPORT),
  lignesAIgnorer: z.int().nonnegative().max(1000),
  aEntete: z.boolean(),
  mapping: z.partialRecord(z.enum(CHAMPS_IMPORT), z.union([z.string().min(1), z.int().nonnegative()])),
  formatDate: z.string().min(1).max(50),
  separateurDecimal: z.enum([',', '.', 'auto']),
  valeursType: z.object({ ENVOI: z.array(z.string()), RECEPTION: z.array(z.string()) }),
  typeSelonSigne: z.boolean(),
  valeursOperateur: z.partialRecord(schemaOperateur, z.array(z.string())).optional(),
  valeursParDefaut: z.partialRecord(z.enum(CHAMPS_IMPORT), z.string()),
  version: z.int().positive(),
  predefini: z.boolean().optional(),
  creeLe: schemaDateHeure,
  modifieLe: schemaDateHeure,
});

// ─── Audit / outbox ─────────────────────────────────────────────────────────

export const schemaAuditEntree = z.object({
  id: schemaIdentifiant,
  horodatage: schemaDateHeure,
  poste: z.string().max(LONGUEUR_MAX.court),
  action: z.enum(ACTIONS_AUDIT),
  entite: z.enum(ENTITES_AUDIT),
  entiteId: schemaIdentifiant.optional(),
  resume: z.string().min(1),
  avant: z.unknown().optional(),
  apres: z.unknown().optional(),
});

export const schemaOutboxSynchro = z.object({
  id: z.int().positive().optional(),
  entite: z.enum(ENTITES_SYNCHRO),
  entiteId: schemaIdentifiant,
  action: z.enum(ACTIONS_SYNCHRO),
  horodatage: schemaDateHeure,
  version: z.int().nonnegative(),
});

// ─── Paramètres ─────────────────────────────────────────────────────────────

export const schemaPinVerrouillage = z.object({
  hachage: z.string().min(1),
  sel: z.string().min(1),
  iterations: z.int().positive(),
});

export const schemaParametresVerrouillage = z.object({
  actif: z.boolean(),
  delaiInactiviteMinutes: z.int().min(1).max(240),
  pin: schemaPinVerrouillage.nullable(),
  tentativesEchouees: z.int().nonnegative(),
  bloqueJusquA: schemaDateHeure.nullable(),
});

export const schemaParametres = z.object({
  cle: z.literal('parametres'),
  nomPoste: z.string().trim().min(1, { error: 'Le nom du poste est obligatoire' }).max(50),
  deviseParDefaut: schemaDevise,
  fraisDansBalance: z.record(schemaOperateur, z.enum(MODES_FRAIS)),
  depotsReduisentBalance: z.boolean(),
  seuilMontantInhabituelCentimes: schemaCentimesPositifsOuNuls,
  seuilSoldeNegatifCentimes: schemaCentimesPositifsOuNuls,
  toleranceEcartCentimes: schemaCentimesPositifsOuNuls,
  fenetreDoublonMinutes: z.int().min(0).max(1440),
  verrouillage: schemaParametresVerrouillage,
  rappelSauvegardeJours: z.int().min(1).max(365),
  derniereSauvegardeLe: schemaDateHeure.nullable(),
  modifieLe: schemaDateHeure,
  version: z.int().nonnegative(),
});

export const schemaInstantane = z.object({
  id: schemaIdentifiant,
  creeLe: schemaDateHeure,
  jour: schemaJour,
  formatVersion: z.int().positive(),
  tailleOctets: z.int().nonnegative(),
  contenu: z.string(),
});

// ─── Utilitaires ────────────────────────────────────────────────────────────

/** Messages lisibles (« champ : message ») d'une erreur Zod. */
export function messagesErreurZod(erreur: z.ZodError): string[] {
  return erreur.issues.map((i) => (i.path.length > 0 ? `${i.path.join('.')} : ${i.message}` : i.message));
}

// ─── Vérifications de cohérence types ⇄ schémas (compilation uniquement) ────

type Egal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Verifier<T extends true> = T;

export type _VerifOperation = Verifier<Egal<z.output<typeof schemaOperation>, Operation>>;
export type _VerifDepot = Verifier<Egal<z.output<typeof schemaDepot>, Depot>>;
export type _VerifPieceJointe = Verifier<Egal<z.output<typeof schemaPieceJointe>, PieceJointe>>;
export type _VerifJournee = Verifier<Egal<z.output<typeof schemaJournee>, Journee>>;
export type _VerifImportLot = Verifier<Egal<z.output<typeof schemaImportLot>, ImportLot>>;
export type _VerifProfilImport = Verifier<Egal<z.output<typeof schemaProfilImport>, ProfilImport>>;
export type _VerifAudit = Verifier<Egal<z.output<typeof schemaAuditEntree>, AuditEntree>>;
export type _VerifOutbox = Verifier<Egal<z.output<typeof schemaOutboxSynchro>, OutboxSynchro>>;
export type _VerifParametres = Verifier<Egal<z.output<typeof schemaParametres>, Parametres>>;
export type _VerifInstantane = Verifier<Egal<z.output<typeof schemaInstantane>, Instantane>>;
