/**
 * « Détection automatique » du profil : on retient le profil dont les colonnes nommées figurent
 * le mieux dans l'en-tête du fichier (au moins 75 %, dont la date et le montant).
 */
import type { ProfilImport } from '@/domaine/types';
import { resoudreColonne } from '../mapping';

export interface ProfilReconnu {
  profil: ProfilImport;
  /** Part des colonnes du profil présentes dans le fichier (0 à 1). */
  score: number;
  colonnesTrouvees: number;
  colonnesAttendues: number;
}

const SEUIL = 0.75;

function evaluer(profil: ProfilImport, entetes: readonly string[]): ProfilReconnu | null {
  if (!profil.aEntete) return null;
  const nommees = Object.entries(profil.mapping).filter((e): e is [string, string] => typeof e[1] === 'string');
  if (nommees.length < 2) return null;
  const trouvees = new Set(nommees.filter(([, colonne]) => resoudreColonne(colonne, entetes) !== null).map(([champ]) => champ));
  const aUneDate = trouvees.has('date') || trouvees.has('dateHeure');
  if (!aUneDate || !trouvees.has('montant')) return null;
  const score = trouvees.size / nommees.length;
  return score >= SEUIL ? { profil, score, colonnesTrouvees: trouvees.size, colonnesAttendues: nommees.length } : null;
}

/** Meilleur profil pour ces en-têtes, ou `null`. À égalité, un profil de l'utilisateur l'emporte. */
export function reconnaitreProfil(entetes: readonly string[], profils: readonly ProfilImport[]): ProfilReconnu | null {
  let meilleur: ProfilReconnu | null = null;
  for (const profil of profils) {
    const r = evaluer(profil, entetes);
    if (!r) continue;
    if (
      !meilleur ||
      r.score > meilleur.score ||
      (r.score === meilleur.score && r.colonnesTrouvees > meilleur.colonnesTrouvees) ||
      (r.score === meilleur.score && r.colonnesTrouvees === meilleur.colonnesTrouvees && meilleur.profil.predefini && !r.profil.predefini)
    ) {
      meilleur = r;
    }
  }
  return meilleur;
}
