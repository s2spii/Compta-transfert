/**
 * État et actions de l'assistant d'import (5 étapes). Toute la logique métier est dans
 * `src/import-csv/` ; ce hook enchaîne les appels et garde l'état de l'écran.
 *
 * Les actions asynchrones (lecture, analyse) sont protégées contre les résultats périmés : seul
 * le dernier lancement met l'état à jour.
 *
 * Sûreté (D-17) :
 * - les corrections et les lignes forcées sont attachées aux réglages qui les ont produites : tout
 *   changement de lecture, de profil, de colonnes ou de conversion les efface (revue #12) ;
 * - sans profil, des dates lisibles en jour/mois ET en mois/jour bloquent la vérification tant que
 *   l'utilisateur n'a pas choisi (revue #18).
 */
import { useMemo, useRef, useState } from 'react';
import type { ChampImport, ProfilImport } from '@/domaine/types';
import { messageErreur } from '@/donnees/erreurs';
import type { AnalyseImport } from '@/import-csv/analyse';
import {
  analyserImport,
  fichierDepuisFile,
  importerEnBrouillon,
  verifierFichier,
  type FichierSource,
  type VerificationFichier,
} from '@/import-csv/importeur';
import { lireOctets, type LectureFichier, type ReglagesLecture } from '@/import-csv/lecture/lecture';
import { indicesPourConfiguration, mappingPourProfil, type IndicesMapping, type MappingResolu } from '@/import-csv/mapping';
import { lectureAutomatique, lectureAvecProfil } from '@/import-csv/preparation';
import { formatsDateAmbigus, type AmbiguiteDate } from '@/import-csv/dates';
import type { ConfigurationImport, LigneConvertie } from '@/import-csv/types';
import type { ActivationRegles, CodeRegle } from '@/import-csv/validation/regles';
import { ecrireActivationRegles, lireActivationRegles } from '../preferences';

export const ETAPES = [
  { id: 'fichier', libelle: 'Fichier' },
  { id: 'apercu', libelle: 'Aperçu' },
  { id: 'colonnes', libelle: 'Colonnes' },
  { id: 'verification', libelle: 'Vérification' },
  { id: 'resultat', libelle: 'Import' },
] as const;
export type Etape = (typeof ETAPES)[number]['id'];

export const CHOIX_AUTOMATIQUE = 'auto';

export interface Travail {
  libelle: string;
  /** De 0 à 1, ou `null` si indéterminé. */
  avancement: number | null;
}

export interface EtatAssistant {
  etape: Etape;
  /** `auto` ou identifiant de profil. */
  choixProfil: string;
  fichier: FichierSource | null;
  verification: VerificationFichier | null;
  /** Profil utilisé (choisi ou reconnu) ; `null` pour un réglage ponctuel. */
  profil: ProfilImport | null;
  profilReconnu: boolean;
  configuration: ConfigurationImport | null;
  lecture: LectureFichier | null;
  indices: IndicesMapping;
  introuvables: MappingResolu['introuvables'];
  analyse: AnalyseImport | null;
  /** Les réglages ont changé depuis la dernière vérification. */
  configurationModifiee: boolean;
  corrections: Record<number, Partial<LigneConvertie>>;
  /** Lignes à importer quand même (doublons certains, transactions annulées). */
  forcerLignes: number[];
  /** Message discret (ex. corrections réinitialisées après un changement de réglage). */
  avis: string | null;
  /** Le format des dates est fixé par un profil, ou choisi explicitement par l'utilisateur. */
  formatDateConfirme: boolean;
  autoriserReimport: boolean;
  activation: ActivationRegles;
  travail: Travail | null;
  erreur: string | null;
  lotId: string | null;
}

function etatInitial(activation: ActivationRegles = {}): EtatAssistant {
  return {
    etape: 'fichier',
    choixProfil: CHOIX_AUTOMATIQUE,
    fichier: null,
    verification: null,
    profil: null,
    profilReconnu: false,
    configuration: null,
    lecture: null,
    indices: {},
    introuvables: [],
    analyse: null,
    configurationModifiee: false,
    corrections: {},
    forcerLignes: [],
    avis: null,
    formatDateConfirme: true,
    autoriserReimport: false,
    activation,
    travail: null,
    erreur: null,
    lotId: null,
  };
}

export interface ActionsAssistant {
  choisirProfil: (choix: string, profils: readonly ProfilImport[]) => Promise<void>;
  deposerFichier: (file: File, profils: readonly ProfilImport[]) => Promise<void>;
  modifierLecture: (reglages: Partial<ReglagesLecture>) => Promise<void>;
  allerA: (etape: Etape) => void;
  modifierIndice: (champ: ChampImport, index: number | undefined) => void;
  modifierConfiguration: (modifs: Partial<ConfigurationImport>) => void;
  verifier: () => Promise<void>;
  appliquerCorrections: (corrections: Record<number, Partial<LigneConvertie>>) => Promise<void>;
  retirerCorrection: (numero: number) => Promise<void>;
  basculerForcage: (numero: number) => Promise<void>;
  modifierActivation: (code: CodeRegle, active: boolean) => Promise<void>;
  autoriserReimport: (autoriser: boolean) => void;
  importer: () => Promise<void>;
  profilEnregistre: (profil: ProfilImport) => void;
  recommencer: () => void;
  fermerErreur: () => void;
  fermerAvis: () => void;
}

export const AVIS_CORRECTIONS_REINITIALISEES = 'Les corrections ont été réinitialisées : les réglages ont changé depuis.';

/** Signature des réglages dont dépendent les corrections (numéros de ligne, valeurs converties). */
function signatureReglages(e: EtatAssistant): string {
  return JSON.stringify([e.configuration, e.indices]);
}

/**
 * Revue #12 : une correction (« montant = 40 € » pour la ligne 7) ou un forçage n'a de sens que pour
 * les réglages avec lesquels il a été fait. Si la lecture (lignes à ignorer : les numéros glissent),
 * le profil, les colonnes ou la conversion changent, on les efface et on le dit.
 */
function proteger(avant: EtatAssistant, apres: EtatAssistant): EtatAssistant {
  const avaitCorrections = Object.keys(avant.corrections).length > 0 || avant.forcerLignes.length > 0;
  // Pas de fichier lu (« Recommencer ») : tout est déjà remis à zéro, rien à signaler.
  if (!avaitCorrections || !apres.lecture) return apres;
  const reglagesChanges = apres.lecture !== avant.lecture || signatureReglages(apres) !== signatureReglages(avant);
  if (!reglagesChanges) return apres;
  return { ...apres, corrections: {}, forcerLignes: [], avis: AVIS_CORRECTIONS_REINITIALISEES };
}

/**
 * Revue #18 : dates à préciser (jour/mois ou mois/jour) avant de vérifier les lignes, ou `null`.
 * Seulement sans profil et tant que l'utilisateur n'a pas choisi de format.
 */
export function formatDateAPreciser(etat: Pick<EtatAssistant, 'formatDateConfirme' | 'lecture' | 'indices'>): AmbiguiteDate | null {
  if (etat.formatDateConfirme || !etat.lecture) return null;
  const colonne = etat.indices.dateHeure ?? etat.indices.date;
  if (colonne === undefined) return null;
  return formatsDateAmbigus(etat.lecture.tableau.lignes.map((l) => l.cellules[colonne] ?? ''));
}

export const MESSAGE_FORMAT_DATE_A_PRECISER = 'Précisez d’abord le format des dates : jour/mois ou mois/jour (étape « Colonnes »).';

/** Index des étapes, pour comparer leur ordre. */
export const rangEtape = (etape: Etape) => ETAPES.findIndex((e) => e.id === etape);

export function useAssistantImport(): { etat: EtatAssistant; actions: ActionsAssistant } {
  const [etat, setEtat] = useState<EtatAssistant>(() => etatInitial(lireActivationRegles()));
  const courant = useRef(etat);
  const jeton = useRef(0);

  const actions = useMemo<ActionsAssistant>(() => {
    const maj = (f: (e: EtatAssistant) => EtatAssistant): EtatAssistant => {
      const suivant = proteger(courant.current, f(courant.current));
      courant.current = suivant;
      setEtat(suivant);
      return suivant;
    };
    const travail = (libelle: string, avancement: number | null = null) => maj((e) => ({ ...e, travail: { libelle, avancement }, erreur: null }));
    const echec = (erreur: unknown) => maj((e) => ({ ...e, travail: null, erreur: messageErreur(erreur) }));

    /** Lecture initiale d'un fichier selon le choix de profil. */
    const preparer = async (fichier: FichierSource, choix: string, profils: readonly ProfilImport[]) => {
      const n = ++jeton.current;
      travail('Lecture du fichier…');
      try {
        const profilChoisi = choix === CHOIX_AUTOMATIQUE ? undefined : profils.find((p) => p.id === choix);
        const [preparation, verification] = await Promise.all([
          profilChoisi ? lectureAvecProfil(fichier.octets, profilChoisi) : lectureAutomatique(fichier.octets, profils),
          verifierFichier(fichier.octets),
        ]);
        if (n !== jeton.current) return;
        maj((e) => ({
          ...etatInitial(e.activation),
          choixProfil: choix,
          etape: 'apercu',
          fichier,
          verification,
          profil: preparation.profil,
          profilReconnu: !profilChoisi && preparation.profil !== null,
          configuration: preparation.configuration,
          lecture: preparation.lecture,
          indices: preparation.mapping.indices,
          introuvables: preparation.mapping.introuvables,
          // Un profil (choisi ou reconnu) fixe le format des dates ; sinon il peut rester à préciser.
          formatDateConfirme: preparation.profil !== null,
        }));
      } catch (e) {
        if (n === jeton.current) echec(e);
      }
    };

    /** Analyse complète avec les réglages courants. */
    const analyser = async (aller = true) => {
      const e = courant.current;
      if (!e.lecture || !e.configuration) return;
      if (formatDateAPreciser(e)) {
        maj((s) => ({ ...s, erreur: MESSAGE_FORMAT_DATE_A_PRECISER }));
        return;
      }
      const n = ++jeton.current;
      travail('Vérification des lignes…', 0);
      try {
        const analyse = await analyserImport(e.lecture.tableau, e.configuration, e.indices, {
          activation: e.activation,
          corrections: e.corrections,
          forcerLignes: new Set(e.forcerLignes),
          surProgression: (a) => {
            if (n === jeton.current) maj((s) => ({ ...s, travail: s.travail ? { ...s.travail, avancement: a } : s.travail }));
          },
        });
        if (n !== jeton.current) return;
        maj((s) => ({ ...s, analyse, configurationModifiee: false, travail: null, etape: aller ? 'verification' : s.etape }));
      } catch (err) {
        if (n === jeton.current) echec(err);
      }
    };

    return {
      choisirProfil: async (choix, profils) => {
        const e = maj((s) => ({ ...s, choixProfil: choix }));
        if (e.fichier) await preparer(e.fichier, choix, profils);
      },
      deposerFichier: async (file, profils) => {
        travail('Lecture du fichier…');
        try {
          const fichier = await fichierDepuisFile(file);
          await preparer(fichier, courant.current.choixProfil, profils);
        } catch (e) {
          echec(e);
        }
      },
      modifierLecture: async (reglages) => {
        const e = courant.current;
        if (!e.fichier || !e.configuration) return;
        const configuration = { ...e.configuration, ...reglages };
        const n = ++jeton.current;
        maj((s) => ({ ...s, configuration, configurationModifiee: true, analyse: null }));
        travail('Lecture du fichier…');
        try {
          const lecture = await lireOctets(e.fichier.octets, configuration);
          if (n !== jeton.current) return;
          const echantillon = lecture.tableau.lignes.slice(0, 50).map((l) => l.cellules);
          const mapping = indicesPourConfiguration(configuration, lecture.tableau.entetes, echantillon);
          maj((s) => ({ ...s, lecture, indices: mapping.indices, introuvables: mapping.introuvables, travail: null }));
        } catch (err) {
          if (n === jeton.current) echec(err);
        }
      },
      allerA: (etape) => maj((e) => ({ ...e, etape, erreur: null })),
      modifierIndice: (champ, index) =>
        maj((e) => {
          if (!e.configuration || !e.lecture) return e;
          const indices = { ...e.indices };
          if (index === undefined) delete indices[champ];
          else indices[champ] = index;
          const mapping = mappingPourProfil(indices, e.lecture.tableau.entetes, e.configuration.aEntete);
          return { ...e, indices, configuration: { ...e.configuration, mapping }, configurationModifiee: true, analyse: null };
        }),
      modifierConfiguration: (modifs) =>
        maj((e) =>
          e.configuration
            ? {
                ...e,
                configuration: { ...e.configuration, ...modifs },
                configurationModifiee: true,
                analyse: null,
                formatDateConfirme: e.formatDateConfirme || modifs.formatDate !== undefined,
              }
            : e,
        ),
      verifier: () => analyser(true),
      appliquerCorrections: async (corrections) => {
        maj((e) => {
          const suivantes = { ...e.corrections };
          for (const [numero, modifs] of Object.entries(corrections)) suivantes[Number(numero)] = { ...suivantes[Number(numero)], ...modifs };
          return { ...e, corrections: suivantes, avis: null };
        });
        await analyser(false);
      },
      retirerCorrection: async (numero) => {
        maj((e) => {
          const suivantes = { ...e.corrections };
          delete suivantes[numero];
          return { ...e, corrections: suivantes };
        });
        await analyser(false);
      },
      basculerForcage: async (numero) => {
        maj((e) => ({
          ...e,
          forcerLignes: e.forcerLignes.includes(numero) ? e.forcerLignes.filter((n) => n !== numero) : [...e.forcerLignes, numero],
          avis: null,
        }));
        await analyser(false);
      },
      modifierActivation: async (code, active) => {
        const e = maj((s) => ({ ...s, activation: { ...s.activation, [code]: active } }));
        ecrireActivationRegles(e.activation);
        await analyser(false);
      },
      autoriserReimport: (autoriser) => maj((e) => ({ ...e, autoriserReimport: autoriser })),
      importer: async () => {
        const e = courant.current;
        if (!e.fichier || !e.verification || !e.analyse) return;
        // Revue K (défaut n° 2) : verrou synchrone (`courant` est une ref) : un second déclenchement
        // pendant l'enregistrement, ou après, ne crée pas un second lot.
        if (e.travail !== null || e.lotId !== null) return;
        travail('Enregistrement en brouillon…');
        try {
          const { lot } = await importerEnBrouillon({
            fichier: e.fichier,
            empreinte: e.verification.empreinte,
            profilId: e.profil?.id ?? null,
            analyse: e.analyse,
            autoriserReimport: e.autoriserReimport,
          });
          maj((s) => ({ ...s, lotId: lot.id, etape: 'resultat', travail: null }));
        } catch (err) {
          echec(err);
        }
      },
      profilEnregistre: (profil) => maj((e) => ({ ...e, profil, choixProfil: profil.id, profilReconnu: false, formatDateConfirme: true })),
      recommencer: () => {
        jeton.current++;
        maj((e) => ({ ...etatInitial(e.activation), choixProfil: e.choixProfil }));
      },
      fermerErreur: () => maj((e) => ({ ...e, erreur: null })),
      fermerAvis: () => maj((e) => ({ ...e, avis: null })),
    };
  }, []);

  return { etat, actions };
}
