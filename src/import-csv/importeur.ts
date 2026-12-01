/**
 * Orchestration de l'import (D-09, étapes 8 à 10) : le SEUL module du moteur qui touche la base.
 *
 *   analyserFichier / analyserImport  → aperçu + rapport (rien n'est écrit)
 *   importerEnBrouillon               → lot `brouillon` + opérations `brouillon` (une transaction)
 *   validerImport                     → validation définitive du lot
 *   annulerImport                     → annulation complète (opérations à la corbeille, motif tracé)
 */
import { formaterDateHeure } from '@/domaine/dates';
import type { ImportLot, Operation } from '@/domaine/types';
import { ErreurEtatInvalide } from '@/donnees/erreurs';
import {
  annulerLot,
  apercuValidationLot,
  creerOperationsEnLot,
  trouverLotsParEmpreinte,
  validerLot,
  type ApercuValidationLot,
  type OptionsValidationLot,
  type ResultatLot,
  type ResultatValidationLot,
  type SaisieOperationImportee,
} from '@/donnees/importLots';
import { joursClotures } from '@/donnees/journees';
import { operationsPourCalcul } from '@/donnees/cacheCalcul';
import { lireParametres } from '@/donnees/parametres';
import { evaluerLignes, joursDesLignes, preparerLignes, type AnalyseImport, type CorrectionsLignes, type LigneAnalysee } from './analyse';
import { empreinteSha256 } from './lecture/empreinte';
import { lireOctets, type LectureFichier } from './lecture/lecture';
import type { TableauCsv } from './lecture/parseur';
import { indicesPourConfiguration, type IndicesMapping, type MappingResolu } from './mapping';
import type { ConfigurationImport } from './types';
import type { ActivationRegles } from './validation/regles';

/** Fichier choisi par l'utilisateur, déjà lu en mémoire. */
export interface FichierSource {
  nom: string;
  tailleOctets: number;
  octets: Uint8Array;
}

/** Taille maximale acceptée (au-delà, le navigateur risque de manquer de mémoire). */
export const TAILLE_MAX_FICHIER_OCTETS = 20 * 1024 * 1024;

/** Lit un `File` (glisser-déposer ou sélection) en mémoire. */
export async function fichierDepuisFile(file: File): Promise<FichierSource> {
  if (file.size > TAILLE_MAX_FICHIER_OCTETS) {
    throw new ErreurEtatInvalide('Ce fichier dépasse 20 Mo : découpez-le en plusieurs fichiers (par mois, par exemple).');
  }
  return { nom: file.name, tailleOctets: file.size, octets: new Uint8Array(await file.arrayBuffer()) };
}

export interface VerificationFichier {
  empreinte: string;
  /** Lots déjà importés depuis ce même fichier (tous statuts). */
  lotsExistants: ImportLot[];
}

/** Empreinte SHA-256 du fichier et lots déjà importés avec la même empreinte. */
export async function verifierFichier(octets: Uint8Array): Promise<VerificationFichier> {
  const empreinte = await empreinteSha256(octets);
  const lotsExistants = await trouverLotsParEmpreinte(empreinte);
  return { empreinte, lotsExistants: lotsExistants.sort((a, b) => b.importeLe.localeCompare(a.importeLe)) };
}

/** Lots non annulés : ceux qui font d'un nouvel import un réimport. */
export function lotsActifs(lots: readonly ImportLot[]): ImportLot[] {
  return lots.filter((l) => l.statut !== 'annule');
}

export interface OptionsAnalyseImport {
  activation?: ActivationRegles;
  corrections?: CorrectionsLignes;
  /** Lignes à importer quand même (doublons certains, transactions annulées). */
  forcerLignes?: ReadonlySet<number>;
  /** Instant de référence (dates futures) ; défaut : maintenant. */
  maintenant?: Date;
  surProgression?: (avancement: number) => void;
}

/** Analyse un tableau déjà lu : charge paramètres, opérations existantes et journées clôturées. */
export async function analyserImport(
  tableau: TableauCsv,
  configuration: ConfigurationImport,
  indices: IndicesMapping,
  options: OptionsAnalyseImport = {},
): Promise<AnalyseImport> {
  const maintenant = options.maintenant ?? new Date();
  const progression = options.surProgression;
  const [parametres, operationsExistantes, preparees] = await Promise.all([
    lireParametres(),
    // Historique partagé (D-18) : pas de relecture complète à chaque analyse de l'assistant.
    operationsPourCalcul(),
    preparerLignes(tableau, configuration, indices, {
      reference: maintenant,
      ...(options.corrections ? { corrections: options.corrections } : {}),
      ...(progression ? { surProgression: (a: number) => progression(a * 0.4) } : {}),
    }),
  ]);
  const clotures = await joursClotures(joursDesLignes(preparees));
  return evaluerLignes(preparees, configuration, indices, {
    maintenant,
    parametres,
    joursClotures: clotures,
    operationsExistantes,
    problemesLecture: tableau.erreurs,
    ...(options.activation ? { activation: options.activation } : {}),
    ...(options.forcerLignes ? { forcerLignes: options.forcerLignes } : {}),
    ...(progression ? { surProgression: (a: number) => progression(0.4 + a * 0.6) } : {}),
  });
}

export interface ResultatAnalyseFichier extends VerificationFichier {
  lecture: LectureFichier;
  mapping: MappingResolu;
  analyse: AnalyseImport;
}

/** Tout-en-un : lecture selon la configuration, mapping (profil complété par la suggestion), analyse. */
export async function analyserFichier(
  fichier: FichierSource,
  configuration: ConfigurationImport,
  options: OptionsAnalyseImport = {},
): Promise<ResultatAnalyseFichier> {
  const [lecture, verification] = await Promise.all([lireOctets(fichier.octets, configuration), verifierFichier(fichier.octets)]);
  const echantillon = lecture.tableau.lignes.slice(0, 20).map((l) => l.cellules);
  const mapping = indicesPourConfiguration(configuration, lecture.tableau.entetes, echantillon);
  const analyse = await analyserImport(lecture.tableau, configuration, mapping.indices, options);
  return { ...verification, lecture, mapping, analyse };
}

export interface DemandeImport {
  fichier: Pick<FichierSource, 'nom' | 'tailleOctets'>;
  empreinte: string;
  /** Profil utilisé (prédéfini ou de l'utilisateur), `null` pour un mapping ponctuel. */
  profilId: string | null;
  analyse: AnalyseImport;
  /** Confirme l'import d'un fichier déjà importé (lot non annulé existant). */
  autoriserReimport?: boolean;
}

/**
 * Saisie d'une ligne à importer, avec la marque de doublon (D-17) : un doublon probable, ou un
 * doublon certain forcé, est relié à l'opération (ou à la ligne du fichier) qu'il semble répéter.
 */
function saisieImportee(ligne: LigneAnalysee, saisie: NonNullable<LigneAnalysee['saisie']>): SaisieOperationImportee {
  const d = ligne.doublon;
  if (!d) return saisie;
  const operationId = d.operations[0]?.id;
  const autreLigne = d.lignes[0];
  if (operationId !== undefined) return { ...saisie, doublonPotentiel: { operationId } };
  if (autreLigne !== undefined) return { ...saisie, doublonPotentiel: { ligne: autreLigne } };
  return saisie;
}

/**
 * Écrit les lignes retenues dans un lot EN BROUILLON (une transaction ; échec total si une
 * journée concernée a été clôturée entre-temps). Les opérations ne comptent pas encore.
 */
export async function importerEnBrouillon(demande: DemandeImport): Promise<{ lot: ImportLot; operations: Operation[] }> {
  // Fichier illisible (guillemet non refermé…) ou réglages incomplets : rien n'est écrit (revue #2).
  const bloquant = demande.analyse.problemesGeneraux[0];
  if (bloquant) throw new ErreurEtatInvalide(`Import impossible : ${bloquant}`);
  const saisies = demande.analyse.lignes.flatMap((l) => (l.aImporter && l.saisie ? [saisieImportee(l, l.saisie)] : []));
  if (saisies.length === 0) throw new ErreurEtatInvalide('Aucune ligne à importer : corrigez les erreurs ou forcez les doublons à importer.');
  if (!demande.autoriserReimport) {
    const deja = lotsActifs(await trouverLotsParEmpreinte(demande.empreinte));
    const dernier = deja.sort((a, b) => b.importeLe.localeCompare(a.importeLe))[0];
    if (dernier) {
      throw new ErreurEtatInvalide(
        `Ce fichier a déjà été importé le ${formaterDateHeure(dernier.importeLe)}. Confirmez que vous voulez l’importer à nouveau.`,
      );
    }
  }
  return creerOperationsEnLot(
    {
      nomFichier: demande.fichier.nom,
      tailleOctets: demande.fichier.tailleOctets,
      empreinteFichier: demande.empreinte,
      profilId: demande.profilId,
      rapport: demande.analyse.rapport,
    },
    saisies,
  );
}

/** Ce que ferait la validation du lot : opérations validées, et doublons possibles laissés en brouillon (D-17). */
export function apercuValidationImport(lotId: string, options: OptionsValidationLot = {}): Promise<ApercuValidationLot> {
  return apercuValidationLot(lotId, options);
}

/**
 * Validation définitive : les brouillons du lot deviennent des opérations validées, SAUF les doublons
 * possibles (marqués à l'import ou repérés maintenant), qui restent en brouillon — à moins que
 * l'utilisateur ne les ait acceptés nommément (`validerAussi`).
 */
export function validerImport(lotId: string, options: OptionsValidationLot = {}): Promise<ResultatValidationLot> {
  return validerLot(lotId, options);
}

/** Annulation complète : toutes les opérations du lot partent à la corbeille (motif tracé). */
export function annulerImport(lotId: string, motif: string): Promise<ResultatLot> {
  return annulerLot(lotId, motif);
}
