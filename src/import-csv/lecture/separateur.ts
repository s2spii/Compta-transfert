/**
 * Étape 2 du pipeline (D-09) : détection du séparateur de colonnes.
 *
 * Pour chaque candidat (`;` `,` tabulation `|`), on compte les champs des premiers enregistrements
 * non vides (guillemets respectés) : le bon séparateur donne un nombre de colonnes **régulier** et
 * supérieur à 1. À régularité égale, le plus grand nombre de colonnes l'emporte (« 150,00 » ne fait
 * donc pas élire la virgule dans un fichier français séparé par des points-virgules).
 */
import type { SeparateurImport } from '@/domaine/types';
import type { ConfianceDetection } from './encodage';
import { enregistrementsNonVides, retirerPremieresLignes } from './lignes';

export type Separateur = Exclude<SeparateurImport, 'auto'>;

/** Ordre de préférence en cas d'égalité parfaite (format français d'abord). */
export const SEPARATEURS: readonly Separateur[] = [';', ',', '\t', '|'];

export const LIBELLES_SEPARATEUR: Readonly<Record<Separateur, string>> = {
  ';': 'Point-virgule ( ; )',
  ',': 'Virgule ( , )',
  '\t': 'Tabulation',
  '|': 'Barre verticale ( | )',
};

export interface ResultatSeparateur {
  separateur: Separateur;
  /** Nombre de colonnes le plus fréquent avec ce séparateur. */
  colonnes: number;
  confiance: ConfianceDetection;
  source: 'detection' | 'force';
}

export interface OptionsDetectionSeparateur {
  choix?: SeparateurImport;
  lignesAIgnorer?: number;
  /** Nombre d'enregistrements non vides analysés (défaut 50). */
  echantillon?: number;
}

/** Nombre de champs d'un enregistrement pour un séparateur donné (guillemets respectés). */
export function compterChamps(enregistrement: string, separateur: string): number {
  let n = 1;
  let entreGuillemets = false;
  for (const c of enregistrement) {
    if (c === '"') entreGuillemets = !entreGuillemets;
    else if (c === separateur && !entreGuillemets) n++;
  }
  return n;
}

interface Mesure {
  separateur: Separateur;
  mode: number;
  coherence: number;
  palier: number;
}

function mesurer(enregistrements: readonly string[], separateur: Separateur): Mesure {
  const frequences = new Map<number, number>();
  for (const e of enregistrements) {
    const n = compterChamps(e, separateur);
    frequences.set(n, (frequences.get(n) ?? 0) + 1);
  }
  let mode = 1;
  let frequence = 0;
  for (const [n, f] of frequences) {
    if (f > frequence || (f === frequence && n > mode)) {
      mode = n;
      frequence = f;
    }
  }
  const coherence = enregistrements.length > 0 ? frequence / enregistrements.length : 0;
  const palier = mode < 2 ? -1 : coherence >= 0.9 ? 2 : coherence >= 0.6 ? 1 : 0;
  return { separateur, mode, coherence, palier };
}

/** Détecte (ou applique) le séparateur de colonnes. */
export function detecterSeparateur(texte: string, options: OptionsDetectionSeparateur = {}): ResultatSeparateur {
  const enregistrements = enregistrementsNonVides(retirerPremieresLignes(texte, options.lignesAIgnorer ?? 0), options.echantillon ?? 50);
  const choix = options.choix ?? 'auto';
  if (choix !== 'auto') {
    return { separateur: choix, colonnes: mesurer(enregistrements, choix).mode, confiance: 'haute', source: 'force' };
  }
  const mesures = SEPARATEURS.map((s) => mesurer(enregistrements, s));
  const [meilleure] = mesures
    .filter((m) => m.palier >= 0)
    .sort((a, b) => b.palier - a.palier || b.mode - a.mode || b.coherence - a.coherence);
  if (!meilleure) return { separateur: ';', colonnes: 1, confiance: 'basse', source: 'detection' };
  const confiance: ConfianceDetection = meilleure.palier === 2 && meilleure.coherence === 1 ? 'haute' : meilleure.palier >= 1 ? 'moyenne' : 'basse';
  return { separateur: meilleure.separateur, colonnes: meilleure.mode, confiance, source: 'detection' };
}

/**
 * Nombre de lignes de titre à sauter avant l'en-tête : index de la première ligne dont le nombre de
 * colonnes est le plus fréquent (au moins 2). Lignes vides comprises dans le compte.
 */
export function suggererLignesAIgnorer(texte: string, separateur: Separateur, echantillon = 60): number {
  const lignes = texte.split(/\r\n|\n|\r/, echantillon);
  const comptes = lignes.map((l) => (l.trim() === '' ? 0 : compterChamps(l, separateur)));
  const frequences = new Map<number, number>();
  for (const n of comptes) if (n > 1) frequences.set(n, (frequences.get(n) ?? 0) + 1);
  let mode = 0;
  let meilleure = 0;
  for (const [n, f] of frequences) {
    if (f > meilleure || (f === meilleure && n > mode)) {
      mode = n;
      meilleure = f;
    }
  }
  if (mode === 0) return 0;
  const index = comptes.indexOf(mode);
  return index < 0 ? 0 : index;
}
