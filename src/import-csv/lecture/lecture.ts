/**
 * Étapes 1 à 4 enchaînées : octets → texte (encodage) → séparateur → tableau.
 * Fonction pure (aucun accès à la base) : relancée à chaque changement de réglage dans l'aperçu.
 */
import type { ConfigurationImport } from '../types';
import { decoderOctets, type ResultatDecodage } from './encodage';
import { analyserCsv, type TableauCsv } from './parseur';
import { detecterSeparateur, type ResultatSeparateur } from './separateur';

export type ReglagesLecture = Pick<ConfigurationImport, 'encodage' | 'separateur' | 'lignesAIgnorer' | 'aEntete'>;

export interface LectureFichier {
  decodage: ResultatDecodage;
  separateur: ResultatSeparateur;
  tableau: TableauCsv;
}

export async function lireOctets(
  octets: Uint8Array,
  reglages: ReglagesLecture,
  options: { surProgression?: (avancement: number) => void } = {},
): Promise<LectureFichier> {
  const decodage = decoderOctets(octets, reglages.encodage);
  const separateur = detecterSeparateur(decodage.texte, { choix: reglages.separateur, lignesAIgnorer: reglages.lignesAIgnorer });
  const tableau = await analyserCsv(decodage.texte, {
    separateur: separateur.separateur,
    lignesAIgnorer: reglages.lignesAIgnorer,
    aEntete: reglages.aEntete,
    ...(options.surProgression ? { surProgression: options.surProgression } : {}),
  });
  return { decodage, separateur, tableau };
}
