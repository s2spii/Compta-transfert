/**
 * Préparation d'un import (fonctions pures, sans base) : première lecture du fichier et
 * configuration de départ, soit d'après un profil choisi, soit par détection automatique.
 *
 * Détection automatique : lecture « auto » → lignes de titre sautées → profil reconnu d'après les
 * en-têtes ; à défaut, configuration ponctuelle (mapping suggéré, format de date déduit des valeurs,
 * « montant négatif = réception » s'il n'y a pas de colonne de type mais des montants négatifs).
 */
import { parserMontant } from '@/domaine/montants';
import type { ProfilImport } from '@/domaine/types';
import { suggererFormatDate } from './dates';
import { lireOctets, type LectureFichier, type ReglagesLecture } from './lecture/lecture';
import type { TableauCsv } from './lecture/parseur';
import { suggererLignesAIgnorer } from './lecture/separateur';
import { indicesPourConfiguration, mappingPourProfil, normaliserCle, type MappingResolu } from './mapping';
import { reconnaitreProfil } from './profils/detection';
import { configurationDepuisProfil, ID_PROFIL_GENERIQUE, PROFILS_PREDEFINIS } from './profils/registre';
import type { ConfigurationImport } from './types';

/** Nombre de lignes examinées pour les suggestions (format de date, signes, mapping). */
const TAILLE_ECHANTILLON = 50;

export interface PreparationImport {
  lecture: LectureFichier;
  configuration: ConfigurationImport;
  mapping: MappingResolu;
}

export interface PreparationAutomatique extends PreparationImport {
  /** Profil reconnu d'après les en-têtes, ou `null` (configuration ponctuelle). */
  profil: ProfilImport | null;
}

const echantillon = (tableau: TableauCsv) => tableau.lignes.slice(0, TAILLE_ECHANTILLON).map((l) => l.cellules);

const memesReglages = (a: ReglagesLecture, b: ReglagesLecture) =>
  a.encodage === b.encodage && a.separateur === b.separateur && a.lignesAIgnorer === b.lignesAIgnorer && a.aEntete === b.aEntete;

/** Lecture selon un profil choisi par l'utilisateur. */
export async function lectureAvecProfil(octets: Uint8Array, profil: ProfilImport): Promise<PreparationImport & { profil: ProfilImport }> {
  const configuration = configurationDepuisProfil(profil);
  const lecture = await lireOctets(octets, configuration);
  return { lecture, configuration, mapping: indicesPourConfiguration(configuration, lecture.tableau.entetes, echantillon(lecture.tableau)), profil };
}

function configurationPonctuelle(lecture: LectureFichier, lignesAIgnorer: number): { configuration: ConfigurationImport; mapping: MappingResolu } {
  const generique = PROFILS_PREDEFINIS.find((p) => p.id === ID_PROFIL_GENERIQUE) ?? PROFILS_PREDEFINIS[0]!;
  const base: ConfigurationImport = { ...configurationDepuisProfil(generique), mapping: {}, operateur: null, lignesAIgnorer };
  const lignes = echantillon(lecture.tableau);
  const mapping = indicesPourConfiguration(base, lecture.tableau.entetes, lignes);
  const { indices } = mapping;

  const colonneDate = indices.dateHeure ?? indices.date;
  const formatDate = colonneDate !== undefined ? suggererFormatDate(lignes.map((l) => l[colonneDate] ?? '')) : null;

  let typeSelonSigne = false;
  if (indices.type === undefined && indices.montant !== undefined) {
    const colonne = indices.montant;
    typeSelonSigne = lignes.some((l) => {
      const r = parserMontant(l[colonne] ?? '');
      return r.ok && r.centimes < 0;
    });
  }

  const configuration: ConfigurationImport = {
    ...base,
    mapping: mappingPourProfil(indices, lecture.tableau.entetes, base.aEntete),
    formatDate: formatDate ?? base.formatDate,
    typeSelonSigne,
  };
  return { configuration, mapping };
}

/** « Détection automatique » : profil reconnu, ou configuration ponctuelle suggérée. */
export async function lectureAutomatique(octets: Uint8Array, profils: readonly ProfilImport[]): Promise<PreparationAutomatique> {
  const reglages: ReglagesLecture = { encodage: 'auto', separateur: 'auto', lignesAIgnorer: 0, aEntete: true };
  let lecture = await lireOctets(octets, reglages);
  const lignesAIgnorer = suggererLignesAIgnorer(lecture.decodage.texte, lecture.separateur.separateur);
  if (lignesAIgnorer > 0) {
    reglages.lignesAIgnorer = lignesAIgnorer;
    lecture = await lireOctets(octets, reglages);
  }

  const reconnu = reconnaitreProfil(lecture.tableau.entetes, profils);
  if (!reconnu) return { lecture, profil: null, ...configurationPonctuelle(lecture, lignesAIgnorer) };

  const configuration = configurationDepuisProfil(reconnu.profil);
  // Un profil qui ne précise pas de lignes à sauter garde celles détectées.
  if (configuration.lignesAIgnorer === 0) configuration.lignesAIgnorer = lignesAIgnorer;
  if (!memesReglages(configuration, reglages)) lecture = await lireOctets(octets, configuration);
  return {
    lecture,
    profil: reconnu.profil,
    configuration,
    mapping: indicesPourConfiguration(configuration, lecture.tableau.entetes, echantillon(lecture.tableau)),
  };
}

export interface ValeurDistincte {
  valeur: string;
  nombre: number;
}

/**
 * Valeurs différentes d'une colonne (sans casse ni accents), avec leur nombre d'occurrences :
 * sert à faire correspondre les valeurs de type ou d'opérateur du fichier.
 */
export function valeursDistinctes(tableau: Pick<TableauCsv, 'lignes'>, index: number, maximum = 40): ValeurDistincte[] {
  const parCle = new Map<string, ValeurDistincte>();
  for (const ligne of tableau.lignes) {
    const valeur = (ligne.cellules[index] ?? '').trim();
    const cle = normaliserCle(valeur);
    if (cle === '') continue;
    const existante = parCle.get(cle);
    if (existante) existante.nombre++;
    else parCle.set(cle, { valeur, nombre: 1 });
  }
  return [...parCle.values()].sort((a, b) => b.nombre - a.nombre || a.valeur.localeCompare(b.valeur, 'fr')).slice(0, maximum);
}
