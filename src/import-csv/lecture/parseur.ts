/**
 * Étape 3 du pipeline (D-09) : texte décodé → tableau (en-têtes + lignes numérotées).
 *
 * PapaParse (chargé à la demande) découpe le texte ; ce module ajoute la numérotation des lignes
 * PHYSIQUES du fichier (celle que l'utilisateur voit dans son tableur), les lignes à ignorer en
 * tête, l'en-tête facultatif, la normalisation des titres et le retrait des lignes vides.
 * Le traitement des lignes se fait par tranches en rendant la main au navigateur.
 */
import type { Separateur } from './separateur';
import { retirerPremieresLignes } from './lignes';

export interface LigneCsv {
  /** Numéro de la ligne dans le fichier (1 = première ligne physique). */
  numero: number;
  cellules: string[];
}

export interface TableauCsv {
  /** Titres des colonnes, uniques (« Colonne n » si absent). */
  entetes: string[];
  lignes: LigneCsv[];
  /** Nombre de colonnes attendu : celui de l'en-tête, sinon le plus fréquent. */
  nombreColonnes: number;
  /** Numéro de la ligne d'en-tête, ou `null` sans en-tête. */
  numeroEntete: number | null;
  lignesVidesIgnorees: number;
  /** Problèmes de structure (guillemet non refermé…). */
  avertissements: string[];
}

export interface OptionsAnalyseCsv {
  separateur: Separateur;
  lignesAIgnorer?: number;
  /** La première ligne (après les lignes ignorées) contient les titres (défaut : vrai). */
  aEntete?: boolean;
  /** Appelé après chaque tranche de lignes traitées (avancement de 0 à 1). */
  surProgression?: (avancement: number) => void;
}

/** Taille des tranches entre deux reprises de main. */
export const TAILLE_TRANCHE = 2000;

/** Laisse le navigateur peindre et traiter les événements entre deux tranches. */
export function rendreLaMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const INVISIBLES = /[\ufeff\u200b\u200e\u200f]/g;

/** Titres nettoyés, colonnes vides nommées « Colonne n », doublons suffixés « (2) ». */
export function normaliserEntetes(brutes: readonly string[]): string[] {
  const vus = new Map<string, number>();
  return brutes.map((brute, index) => {
    const nettoye = brute.replace(INVISIBLES, '').replace(/\s+/g, ' ').trim() || `Colonne ${index + 1}`;
    const cle = nettoye.toLowerCase();
    const occurrences = (vus.get(cle) ?? 0) + 1;
    vus.set(cle, occurrences);
    return occurrences > 1 ? `${nettoye} (${occurrences})` : nettoye;
  });
}

const SAUTS_DE_LIGNE = /\r\n|\r|\n/g;

function sautsDeLigne(cellules: readonly string[]): number {
  let n = 0;
  for (const c of cellules) n += c.match(SAUTS_DE_LIGNE)?.length ?? 0;
  return n;
}

function estVide(cellules: readonly string[]): boolean {
  return cellules.every((c) => c.trim() === '');
}

function modeLongueurs(lignes: readonly LigneCsv[]): number {
  const frequences = new Map<number, number>();
  let mode = 0;
  let meilleure = 0;
  for (const l of lignes) {
    const f = (frequences.get(l.cellules.length) ?? 0) + 1;
    frequences.set(l.cellules.length, f);
    if (f > meilleure) {
      meilleure = f;
      mode = l.cellules.length;
    }
  }
  return mode;
}

/** Découpe le texte en tableau. */
export async function analyserCsv(texte: string, options: OptionsAnalyseCsv): Promise<TableauCsv> {
  const lignesAIgnorer = options.lignesAIgnorer ?? 0;
  const aEntete = options.aEntete ?? true;
  const contenu = retirerPremieresLignes(texte, lignesAIgnorer).replace(/(\r\n|\r|\n)$/, '');
  if (contenu.trim() === '') {
    return { entetes: [], lignes: [], nombreColonnes: 0, numeroEntete: null, lignesVidesIgnorees: 0, avertissements: [] };
  }

  const { default: Papa } = await import('papaparse');
  const resultat = Papa.parse<string[]>(contenu, { delimiter: options.separateur, skipEmptyLines: false, header: false });

  const lignes: LigneCsv[] = [];
  let entetesBrutes: string[] | null = null;
  let numeroEntete: number | null = null;
  let lignesVidesIgnorees = 0;
  let numero = lignesAIgnorer + 1;
  const enregistrements = resultat.data;

  for (let debut = 0; debut < enregistrements.length; debut += TAILLE_TRANCHE) {
    const fin = Math.min(debut + TAILLE_TRANCHE, enregistrements.length);
    for (let i = debut; i < fin; i++) {
      const cellules = enregistrements[i] ?? [];
      const numeroCourant = numero;
      numero += 1 + sautsDeLigne(cellules);
      if (estVide(cellules)) {
        lignesVidesIgnorees++;
      } else if (aEntete && entetesBrutes === null) {
        entetesBrutes = cellules;
        numeroEntete = numeroCourant;
      } else {
        lignes.push({ numero: numeroCourant, cellules });
      }
    }
    options.surProgression?.(fin / enregistrements.length);
    if (fin < enregistrements.length) await rendreLaMain();
  }

  const nombreColonnes = entetesBrutes ? entetesBrutes.length : modeLongueurs(lignes);
  let largeur = entetesBrutes?.length ?? 0;
  for (const l of lignes) if (l.cellules.length > largeur) largeur = l.cellules.length;
  const brutes = Array.from({ length: largeur }, (_, i) => entetesBrutes?.[i] ?? '');
  const avertissements = resultat.errors
    .filter((e) => e.type === 'Quotes')
    .map((e) => `Guillemet non refermé vers l’enregistrement ${e.row !== undefined ? e.row + 1 : '?'} : vérifiez le fichier.`);

  return { entetes: normaliserEntetes(brutes), lignes, nombreColonnes, numeroEntete, lignesVidesIgnorees, avertissements };
}
