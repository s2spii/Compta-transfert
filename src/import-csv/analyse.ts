/**
 * Cœur PUR du moteur d'import (D-09, étapes 5 à 8) : tableau CSV + configuration → analyse.
 *
 *   preparerLignes  : mapping → valeurs → conversion (+ corrections demandées par l'utilisateur)
 *   evaluerLignes   : règles de validation → contrôle Zod final → doublons → statut de chaque ligne
 *   analyserLignes  : les deux enchaînés
 *
 * Aucune dépendance à la base : les opérations existantes, les journées clôturées et les
 * paramètres sont fournis par l'appelant (`importeur.ts`). Le traitement se fait par tranches
 * en rendant la main au navigateur (10 000 lignes et plus sans figer l'écran).
 */
import { jourLocal, type Jour } from '@/domaine/dates';
import { messagesErreurZod, schemaSaisieOperation, type SaisieOperation } from '@/domaine/schemas';
import type { LigneRapportImport, Operation, Parametres, RapportImport, StatutLigneImport } from '@/domaine/types';
import { convertirValeurs } from './conversion';
import { DetecteurDoublons, type ResultatDoublonLigne } from './doublons';
import { rendreLaMain, TAILLE_TRANCHE, type TableauCsv } from './lecture/parseur';
import { extraireValeurs, type IndicesMapping } from './mapping';
import { deduireSeparateursDecimaux } from './separateurDecimal';
import type { ConfigurationImport, ContexteValidation, LigneATraiter, LigneConvertie, ProblemeLigne } from './types';
import { reglesActives, validerLigne, type ActivationRegles } from './validation/regles';

/** Règle des transactions annulées : la seule ligne « ignorée » que l'utilisateur peut forcer. */
const CODE_ANNULEE = 'transaction_annulee';

/** Statut d'une ligne dans l'assistant (plus fin que celui du rapport enregistré). */
export type StatutLigneAnalyse = 'ok' | 'avertissement' | 'erreur' | 'doublon' | 'ignoree';

export const STATUTS_LIGNE_ANALYSE: readonly StatutLigneAnalyse[] = ['ok', 'avertissement', 'erreur', 'doublon', 'ignoree'];

export const LIBELLES_STATUT_LIGNE: Readonly<Record<StatutLigneAnalyse, string>> = {
  ok: 'Prête',
  avertissement: 'À vérifier',
  erreur: 'Erreur',
  doublon: 'Doublon',
  ignoree: 'Ignorée',
};

/** Corrections appliquées à la ligne convertie, par numéro de ligne. */
export type CorrectionsLignes = Readonly<Record<number, Partial<LigneConvertie>>>;

export interface LignePreparee extends LigneATraiter {
  /** Une correction de l'utilisateur a été appliquée. */
  corrigee: boolean;
}

export interface LigneAnalysee extends LignePreparee {
  problemes: ProblemeLigne[];
  doublon: ResultatDoublonLigne | null;
  statut: StatutLigneAnalyse;
  /** La ligne sera écrite dans le lot (prête, à vérifier, ou doublon forcé). */
  aImporter: boolean;
  /** Doublon certain ou transaction annulée importé malgré tout, à la demande de l'utilisateur. */
  forcee: boolean;
  /** Saisie prête pour `creerOperationsEnLot` (lignes à importer uniquement). */
  saisie: SaisieOperation | null;
}

export interface ResumeAnalyse {
  total: number;
  aImporter: number;
  ok: number;
  avertissements: number;
  erreurs: number;
  /** Doublons certains écartés. */
  doublons: number;
  /** Doublons probables (importés avec avertissement). */
  doublonsProbables: number;
  ignorees: number;
  /** Doublons certains importés malgré tout. */
  forcees: number;
}

export interface AnalyseImport {
  lignes: LigneAnalysee[];
  resume: ResumeAnalyse;
  /** Rapport au format du lot d'import (D-04). */
  rapport: RapportImport;
  /**
   * Problèmes BLOQUANTS pour tout le fichier : structure illisible (guillemet non refermé…) ou
   * réglages manquants. L'import est refusé tant qu'il en reste.
   */
  problemesGeneraux: string[];
  /** Jours concernés par les lignes datées. */
  jours: Jour[];
}

export interface OptionsPreparation {
  corrections?: CorrectionsLignes;
  /** Date de référence pour les années sur deux chiffres (défaut : maintenant). */
  reference?: Date;
  surProgression?: (avancement: number) => void;
}

export interface OptionsEvaluation {
  maintenant: Date;
  parametres: Pick<Parametres, 'deviseParDefaut' | 'seuilMontantInhabituelCentimes' | 'fenetreDoublonMinutes'>;
  joursClotures: ReadonlySet<Jour>;
  /** Opérations déjà en base (toutes : le détecteur écarte supprimées et annulées). */
  operationsExistantes: readonly Operation[];
  activation?: ActivationRegles;
  /**
   * Numéros des lignes à importer « quand même », à la demande de l'utilisateur : doublons certains
   * et transactions annulées (ignorées par défaut).
   */
  forcerLignes?: ReadonlySet<number>;
  /** Erreurs de structure du fichier (guillemets) : bloquantes, reprises dans `problemesGeneraux`. */
  problemesLecture?: readonly string[];
  surProgression?: (avancement: number) => void;
}

async function parTranches<T>(elements: readonly T[], traiter: (element: T) => void, surProgression?: (avancement: number) => void): Promise<void> {
  for (let debut = 0; debut < elements.length; debut += TAILLE_TRANCHE) {
    const fin = Math.min(debut + TAILLE_TRANCHE, elements.length);
    for (let i = debut; i < fin; i++) traiter(elements[i]!);
    surProgression?.(fin / elements.length);
    if (fin < elements.length) await rendreLaMain();
  }
  if (elements.length === 0) surProgression?.(1);
}

/** Étape « mapping + conversion » de chaque ligne du tableau. */
export async function preparerLignes(
  tableau: TableauCsv,
  configuration: ConfigurationImport,
  indices: IndicesMapping,
  options: OptionsPreparation = {},
): Promise<LignePreparee[]> {
  const resultat: LignePreparee[] = [];
  const reference = options.reference ?? new Date();
  // Séparateur décimal « automatique » : déduit de toute la colonne, jamais valeur par valeur.
  const separateursDecimaux = configuration.separateurDecimal === 'auto' ? deduireSeparateursDecimaux(tableau.lignes.map((l) => l.cellules), indices) : {};
  await parTranches(
    tableau.lignes,
    (ligne) => {
      const valeursLues = extraireValeurs(ligne.cellules, indices, {});
      const valeurs = extraireValeurs(ligne.cellules, indices, configuration.valeursParDefaut);
      const { convertie, erreurs, avertissements } = convertirValeurs(valeurs, configuration, { reference, separateursDecimaux });
      const correction = options.corrections?.[ligne.numero];
      if (correction) {
        Object.assign(convertie, correction);
        for (const champ of Object.keys(correction) as (keyof LigneConvertie)[]) {
          delete erreurs[champ];
          delete avertissements[champ];
        }
      }
      resultat.push({
        numero: ligne.numero,
        cellules: ligne.cellules,
        nombreColonnesAttendu: tableau.nombreColonnes,
        valeursLues,
        valeurs,
        convertie,
        erreurs,
        avertissements,
        corrigee: correction !== undefined,
      });
    },
    options.surProgression,
  );
  return resultat;
}

/** Jours (triés, sans doublon) des lignes dont la date est lisible. */
export function joursDesLignes(lignes: readonly LigneATraiter[]): Jour[] {
  const jours = new Set<Jour>();
  for (const l of lignes) if (l.convertie.dateHeure) jours.add(jourLocal(l.convertie.dateHeure));
  return [...jours].sort();
}

function construireSaisie(numero: number, c: LigneConvertie): SaisieOperation {
  const saisie: SaisieOperation = {
    dateHeure: c.dateHeure!,
    operateur: c.operateur!,
    type: c.type!,
    montantCentimes: c.montantCentimes!,
  };
  if (c.devise !== undefined) saisie.devise = c.devise;
  if (c.fraisCentimes !== undefined) saisie.fraisCentimes = c.fraisCentimes;
  if (c.commissionCentimes !== undefined) saisie.commissionCentimes = c.commissionCentimes;
  if (c.reference !== undefined) saisie.reference = c.reference;
  if (c.mtcn !== undefined) saisie.mtcn = c.mtcn;
  if (c.client !== undefined) saisie.client = c.client;
  if (c.commentaire !== undefined) saisie.commentaire = c.commentaire;
  saisie.statut = 'brouillon';
  saisie.ligneImport = numero;
  return saisie;
}

const STATUT_RAPPORT: Record<StatutLigneAnalyse, StatutLigneImport> = {
  ok: 'importee',
  avertissement: 'importee',
  erreur: 'erreur',
  doublon: 'doublon',
  ignoree: 'ignoree',
};

/** Évalue une ligne préparée : règles, contrôle Zod, doublons ; décide de son statut. */
function evaluerLigne(
  ligne: LignePreparee,
  contexte: ContexteValidation,
  regles: ReturnType<typeof reglesActives>,
  detecteur: DetecteurDoublons,
  forcer: ReadonlySet<number>,
): LigneAnalysee {
  let problemes = validerLigne(ligne, contexte, regles);
  const base = { ...ligne, doublon: null, forcee: false, saisie: null, aImporter: false };

  const ignorants = problemes.filter((p) => p.ignorer);
  // Une transaction annulée n'est ignorée que par défaut : l'utilisateur peut la forcer.
  const annuleeForcee = ignorants.length > 0 && ignorants.every((p) => p.code === CODE_ANNULEE) && forcer.has(ligne.numero);
  if (ignorants.length > 0 && !annuleeForcee) return { ...base, problemes: ignorants, statut: 'ignoree' };
  if (annuleeForcee) {
    problemes = problemes.map((p) =>
      p.code === CODE_ANNULEE ? { code: p.code, niveau: 'avertissement', message: `${p.message.replace(/ : ignorée, elle ne compte pas\.$/, '.')} Ligne importée quand même à votre demande.` } : p,
    );
  }
  if (problemes.some((p) => p.niveau === 'erreur')) return { ...base, problemes, forcee: annuleeForcee, statut: 'erreur' };

  const saisie = construireSaisie(ligne.numero, ligne.convertie);
  const verification = schemaSaisieOperation.safeParse(saisie);
  if (!verification.success) {
    const messages = messagesErreurZod(verification.error).map((message) => ({ code: 'schema', niveau: 'erreur' as const, message }));
    return { ...base, problemes: [...problemes, ...messages], statut: 'erreur' };
  }

  const candidat = { numero: ligne.numero, ...saisie, mtcn: saisie.mtcn, reference: saisie.reference };
  const doublon = detecteur.verifier(candidat);
  let forcee = annuleeForcee;
  if (doublon?.niveau === 'fort') {
    if (!forcer.has(ligne.numero)) {
      problemes.push({
        code: 'doublon_fort',
        niveau: 'avertissement',
        message: doublon.message,
        correction: { libelle: 'Si ce n’est pas un doublon, cochez « Importer quand même ».' },
      });
      return { ...base, problemes, doublon, statut: 'doublon' };
    }
    forcee = true;
    problemes.push({
      code: 'doublon_fort',
      niveau: 'avertissement',
      message: `${doublon.message} Ligne importée quand même à votre demande : elle restera en brouillon à la validation du lot.`,
    });
  } else if (doublon?.niveau === 'probable') {
    // D-17 : importée en brouillon AVEC une marque ; la validation du lot ne la validera pas.
    problemes.push({
      code: 'doublon_probable',
      niveau: 'avertissement',
      message: `${doublon.message} Importée en brouillon : elle restera en brouillon à la validation du lot, vérifiez-la.`,
    });
  }

  detecteur.enregistrer(candidat);
  return {
    ...base,
    problemes,
    doublon,
    forcee,
    saisie,
    aImporter: true,
    statut: problemes.length > 0 ? 'avertissement' : 'ok',
  };
}

/** Réglages manquants (aucune colonne de date, de montant, de type ou d'opérateur). */
export function problemesConfiguration(configuration: ConfigurationImport, indices: IndicesMapping): string[] {
  const defauts = configuration.valeursParDefaut;
  const problemes: string[] = [];
  if (indices.date === undefined && indices.dateHeure === undefined && !defauts.date && !defauts.dateHeure) {
    problemes.push('Aucune colonne de date n’est choisie.');
  }
  if (indices.montant === undefined && !defauts.montant) problemes.push('Aucune colonne de montant n’est choisie.');
  if (indices.type === undefined && !defauts.type && !configuration.typeSelonSigne) {
    problemes.push('Aucun type d’opération : choisissez sa colonne, une valeur par défaut, ou « montant négatif = réception ».');
  }
  if (configuration.operateur === null && indices.operateur === undefined && !defauts.operateur) {
    problemes.push('Aucun opérateur : choisissez-en un pour tout le fichier, ou la colonne qui l’indique.');
  }
  return problemes;
}

function resumer(lignes: readonly LigneAnalysee[]): ResumeAnalyse {
  const resume: ResumeAnalyse = { total: lignes.length, aImporter: 0, ok: 0, avertissements: 0, erreurs: 0, doublons: 0, doublonsProbables: 0, ignorees: 0, forcees: 0 };
  for (const l of lignes) {
    if (l.aImporter) resume.aImporter++;
    if (l.forcee) resume.forcees++;
    if (l.doublon?.niveau === 'probable' && l.aImporter) resume.doublonsProbables++;
    if (l.statut === 'ok') resume.ok++;
    else if (l.statut === 'avertissement') resume.avertissements++;
    else if (l.statut === 'erreur') resume.erreurs++;
    else if (l.statut === 'doublon') resume.doublons++;
    else resume.ignorees++;
  }
  return resume;
}

/** Rapport enregistré avec le lot (D-04) : une entrée par ligne analysée. */
export function construireRapport(lignes: readonly LigneAnalysee[]): RapportImport {
  const resume = resumer(lignes);
  return {
    total: resume.total,
    importees: resume.aImporter,
    ignorees: resume.ignorees,
    erreurs: resume.erreurs,
    doublons: resume.doublons,
    lignes: lignes.map((l): LigneRapportImport => {
      const correction = l.problemes.find((p) => p.correction)?.correction?.libelle;
      return {
        numero: l.numero,
        statut: STATUT_RAPPORT[l.statut],
        messages: l.problemes.map((p) => p.message),
        ...(correction ? { correction } : {}),
      };
    }),
  };
}

/** Étape « règles + doublons » de lignes déjà préparées. */
export async function evaluerLignes(
  lignes: readonly LignePreparee[],
  configuration: ConfigurationImport,
  indices: IndicesMapping,
  options: OptionsEvaluation,
): Promise<AnalyseImport> {
  const contexte: ContexteValidation = { maintenant: options.maintenant, parametres: options.parametres, joursClotures: options.joursClotures };
  const regles = reglesActives(options.activation);
  const detecteur = new DetecteurDoublons(options.operationsExistantes, options.parametres);
  const forcer = options.forcerLignes ?? new Set<number>();
  const analysees: LigneAnalysee[] = [];
  await parTranches(lignes, (l) => analysees.push(evaluerLigne(l, contexte, regles, detecteur, forcer)), options.surProgression);
  return {
    lignes: analysees,
    resume: resumer(analysees),
    rapport: construireRapport(analysees),
    problemesGeneraux: [...(options.problemesLecture ?? []), ...problemesConfiguration(configuration, indices)],
    jours: joursDesLignes(lignes),
  };
}

/** Pipeline complet (préparation puis évaluation) pour un tableau déjà lu. */
export async function analyserLignes(
  tableau: TableauCsv,
  configuration: ConfigurationImport,
  indices: IndicesMapping,
  options: OptionsEvaluation & { corrections?: CorrectionsLignes },
): Promise<AnalyseImport> {
  const progression = options.surProgression;
  const preparees = await preparerLignes(tableau, configuration, indices, {
    reference: options.maintenant,
    ...(options.corrections ? { corrections: options.corrections } : {}),
    ...(progression ? { surProgression: (a: number) => progression(a / 2) } : {}),
  });
  return evaluerLignes(preparees, configuration, indices, {
    ...options,
    problemesLecture: tableau.erreurs,
    ...(progression ? { surProgression: (a: number) => progression(0.5 + a / 2) } : {}),
  });
}
