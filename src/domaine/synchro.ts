/**
 * Protocole de synchronisation chiffrée, partagé par l'appareil et le serveur (fonctions Netlify).
 * Module pur : seuls `zod` et `./types` sont importés, par chemins relatifs (le bundler du serveur
 * ne lit pas l'alias `@/`).
 */
import { z } from 'zod';
import type { EntiteSynchro } from './types';

export const TABLES_SYNCHRO = [
  'operations',
  'depots',
  'piecesJointes',
  'journees',
  'importLots',
  'profilsImport',
  'audit',
  'parametres',
] as const;
export type TableSynchro = (typeof TABLES_SYNCHRO)[number];

export const TABLE_DE_ENTITE: Record<EntiteSynchro, TableSynchro> = {
  operation: 'operations',
  depot: 'depots',
  piece_jointe: 'piecesJointes',
  journee: 'journees',
  import: 'importLots',
  profil_import: 'profilsImport',
  audit: 'audit',
  parametres: 'parametres',
};

/** Tables métier : les mêmes, sans l'audit (journal local) ni les paramètres (fusion par champs). */
export const TABLES_METIER_SYNCHRO = [
  'operations',
  'depots',
  'piecesJointes',
  'journees',
  'importLots',
  'profilsImport',
] as const;

/** Octets maximum d'une requête (limite Netlify : environ 6 Mo). */
export const TAILLE_MAX_LOT = 4 * 1024 * 1024;
/** Caractères base64 maximum du contenu chiffré d'un enregistrement. */
export const TAILLE_MAX_CONTENU = 512 * 1024;
export const TAILLE_MORCEAU_PIECE = 1024 * 1024;
export const LIMITE_PULL = 500;
export const ENTETE_CSRF = 'X-Compta-Transfert';
export const ITERATIONS_SYNCHRO = 600_000;
export const LONGUEUR_MIN_MOT_DE_PASSE_SYNCHRO = 12;
export const QUOTA_OCTETS = 512 * 1024 * 1024;

export const CODES_ERREUR_API = [
  'requete_invalide',
  'non_connecte',
  'csrf',
  'compte_existant',
  'compte_absent',
  'code_invalide',
  'identifiants_invalides',
  'temporise',
  'generation_perimee',
  'trop_volumineux',
  'introuvable',
  'interne',
] as const;
export type CodeErreurApi = (typeof CODES_ERREUR_API)[number];

const schemaTable = z.enum(TABLES_SYNCHRO);
const schemaId = z.string().min(1).max(200);
const schemaContenu = z.string().max(TAILLE_MAX_CONTENU);
const schemaRev = z.int().min(1);

export const schemaEnregistrementServeur = z.object({
  table: schemaTable,
  id: schemaId,
  rev: schemaRev,
  supprime: z.boolean(),
  contenu: schemaContenu,
});
export type EnregistrementServeur = z.infer<typeof schemaEnregistrementServeur>;

export const schemaChangement = z.object({
  table: schemaTable,
  id: schemaId,
  revBase: z.int().min(0),
  supprime: z.boolean(),
  contenu: schemaContenu,
});
export type Changement = z.infer<typeof schemaChangement>;

export const schemaRequetePush = z.object({
  generation: z.int().min(1),
  changements: z.array(schemaChangement).max(500),
});
/** Restauration du compte : `restaurationId` rend la requête rejouable sans effet de bord. */
export const schemaRequeteRestauration = z.object({ generation: z.int().min(1), restaurationId: z.string().min(1).max(100) });
export type RequeteRestauration = z.infer<typeof schemaRequeteRestauration>;

export type RequetePush = z.infer<typeof schemaRequetePush>;

export const schemaResultatPush = z.discriminatedUnion('statut', [
  z.object({ statut: z.literal('accepte'), table: schemaTable, id: schemaId, rev: schemaRev }),
  z.object({ statut: z.literal('conflit'), table: schemaTable, id: schemaId, actuel: schemaEnregistrementServeur }),
]);
export type ResultatPush = z.infer<typeof schemaResultatPush>;

export const schemaReponsePush = z.object({ resultats: z.array(schemaResultatPush) });
export type ReponsePush = z.infer<typeof schemaReponsePush>;

export const schemaReponsePull = z.object({
  generation: z.int().min(1),
  enregistrements: z.array(schemaEnregistrementServeur),
  curseur: z.int().min(0),
  termine: z.boolean(),
});
export type ReponsePull = z.infer<typeof schemaReponsePull>;

export const schemaEtatCompte = z.object({
  existe: z.boolean(),
  sel: z.string().optional(),
  iterations: z.int().optional(),
  generation: z.int().optional(),
  /** Identité du compte : date de création (ISO). Change si le compte est remis à zéro puis recréé. */
  creeLe: z.string().optional(),
});
export type EtatCompte = z.infer<typeof schemaEtatCompte>;

export const schemaCreationCompte = z.object({
  codeInscription: z.string().min(1),
  sel: z.string().min(1),
  iterations: z.int().min(1),
  cleConnexion: z.string().min(1),
  cleDonneesEmballee: z.string().min(1),
  codeSecours: z.string().min(1),
  nomAppareil: z.string().min(1).max(60),
});
export type CreationCompte = z.infer<typeof schemaCreationCompte>;

export const schemaConnexion = z.object({
  cleConnexion: z.string().min(1),
  nomAppareil: z.string().min(1).max(60),
});
export type Connexion = z.infer<typeof schemaConnexion>;

export const schemaReponseConnexion = z.object({
  cleDonneesEmballee: z.string().min(1),
  generation: z.int().min(1),
  appareilId: z.string().min(1),
});
export type ReponseConnexion = z.infer<typeof schemaReponseConnexion>;

export const schemaChangementMotDePasse = z.object({
  ancienneCleConnexion: z.string().min(1),
  sel: z.string().min(1),
  iterations: z.int().min(1),
  cleConnexion: z.string().min(1),
  cleDonneesEmballee: z.string().min(1),
});
export type ChangementMotDePasse = z.infer<typeof schemaChangementMotDePasse>;

export const schemaSecours = z.object({
  codeSecours: z.string().min(1),
  sel: z.string().min(1),
  iterations: z.int().min(1),
  cleConnexion: z.string().min(1),
  cleDonneesEmballee: z.string().min(1),
  nomAppareil: z.string().min(1).max(60),
});
export type Secours = z.infer<typeof schemaSecours>;

export const schemaRemiseAZero = z.object({ codeSecours: z.string().min(1) });
export type RemiseAZero = z.infer<typeof schemaRemiseAZero>;

export const schemaAppareil = z.object({
  id: z.string().min(1),
  nom: z.string(),
  creeLe: z.string(),
  vuLe: z.string(),
  courant: z.boolean(),
});
export type Appareil = z.infer<typeof schemaAppareil>;

export const schemaErreurApi = z.object({
  code: z.enum(CODES_ERREUR_API),
  message: z.string(),
  reessayerDansMs: z.int().min(0).optional(),
});
export type ErreurApi = z.infer<typeof schemaErreurApi>;

/** Alphabet base32 Crockford du code de secours. */
export const ALPHABET_CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Normalise une saisie : majuscules, sans espaces ni tirets, `O` → `0`, `I`/`L` → `1` (appareil et serveur). */
export function normaliserCodeSecours(saisie: string): string {
  return saisie
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}
