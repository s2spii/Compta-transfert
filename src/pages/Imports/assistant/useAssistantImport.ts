/**
 * État et actions de l'assistant d'import (5 étapes). Toute la logique métier est dans
 * `src/import-csv/` ; ce hook enchaîne les appels et garde l'état de l'écran.
 *
 * Les actions asynchrones (lecture, analyse) sont protégées contre les résultats périmés : seul
 * le dernier lancement met l'état à jour.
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
  forcerDoublons: number[];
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
    forcerDoublons: [],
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
}

/** Index des étapes, pour comparer leur ordre. */
export const rangEtape = (etape: Etape) => ETAPES.findIndex((e) => e.id === etape);

export function useAssistantImport(): { etat: EtatAssistant; actions: ActionsAssistant } {
  const [etat, setEtat] = useState<EtatAssistant>(() => etatInitial(lireActivationRegles()));
  const courant = useRef(etat);
  const jeton = useRef(0);

  const actions = useMemo<ActionsAssistant>(() => {
    const maj = (f: (e: EtatAssistant) => EtatAssistant): EtatAssistant => {
      const suivant = f(courant.current);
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
        }));
      } catch (e) {
        if (n === jeton.current) echec(e);
      }
    };

    /** Analyse complète avec les réglages courants. */
    const analyser = async (aller = true) => {
      const e = courant.current;
      if (!e.lecture || !e.configuration) return;
      const n = ++jeton.current;
      travail('Vérification des lignes…', 0);
      try {
        const analyse = await analyserImport(e.lecture.tableau, e.configuration, e.indices, {
          activation: e.activation,
          corrections: e.corrections,
          forcerDoublons: new Set(e.forcerDoublons),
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
        maj((e) => (e.configuration ? { ...e, configuration: { ...e.configuration, ...modifs }, configurationModifiee: true, analyse: null } : e)),
      verifier: () => analyser(true),
      appliquerCorrections: async (corrections) => {
        maj((e) => {
          const suivantes = { ...e.corrections };
          for (const [numero, modifs] of Object.entries(corrections)) suivantes[Number(numero)] = { ...suivantes[Number(numero)], ...modifs };
          return { ...e, corrections: suivantes };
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
          forcerDoublons: e.forcerDoublons.includes(numero) ? e.forcerDoublons.filter((n) => n !== numero) : [...e.forcerDoublons, numero],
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
      profilEnregistre: (profil) => maj((e) => ({ ...e, profil, choixProfil: profil.id, profilReconnu: false })),
      recommencer: () => {
        jeton.current++;
        maj((e) => ({ ...etatInitial(e.activation), choixProfil: e.choixProfil }));
      },
      fermerErreur: () => maj((e) => ({ ...e, erreur: null })),
    };
  }, []);

  return { etat, actions };
}
