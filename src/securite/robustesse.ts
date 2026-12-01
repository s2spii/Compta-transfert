/**
 * Indicateur de robustesse d'un mot de passe de sauvegarde (heuristique locale, sans
 * dictionnaire externe) : entropie estimée, pénalités pour les mots de passe courants,
 * répétitions, suites clavier et le motif « mot + année ».
 */

export const LONGUEUR_MIN_MOT_DE_PASSE = 10;

export const LIBELLES_ROBUSTESSE = ['Très faible', 'Faible', 'Moyen', 'Bon', 'Excellent'] as const;

export interface Robustesse {
  /** 0 (très faible) à 4 (excellent). */
  score: 0 | 1 | 2 | 3 | 4;
  libelle: (typeof LIBELLES_ROBUSTESSE)[number];
  /** Conseil d'amélioration, `null` si le score est maximal. */
  conseil: string | null;
  /** Assez solide pour chiffrer une sauvegarde (longueur minimale et score ≥ 2). */
  acceptable: boolean;
}

const COURANTS = new Set([
  'motdepasse', 'password', 'passw', 'azerty', 'qwerty', 'soleil', 'bonjour', 'doudou', 'loulou', 'chouchou',
  'marseille', 'iloveyou', 'jetaime', 'admin', 'administrateur', 'compta', 'comptatransfert', 'transfert',
  'western', 'westernunion', 'moneygram', 'ria', 'abc', 'abcdef', 'secret', 'sauvegarde',
]);

const RANGEES_CLAVIER = ['azertyuiop', 'qsdfghjklm', 'wxcvbn', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890', '0987654321'];

function tailleAlphabet(mdp: string): number {
  let taille = 0;
  if (/[a-z]/.test(mdp)) taille += 26;
  if (/[A-Z]/.test(mdp)) taille += 26;
  if (/[0-9]/.test(mdp)) taille += 10;
  if (/[^A-Za-z0-9]/.test(mdp)) taille += 33;
  return taille;
}

function proportionSuites(mdp: string): number {
  const codes = Array.from(mdp, (c) => c.codePointAt(0) ?? 0);
  if (codes.length < 2) return 0;
  let suites = 0;
  for (let i = 1; i < codes.length; i += 1) {
    const ecart = (codes[i] ?? 0) - (codes[i - 1] ?? 0);
    if (ecart >= -1 && ecart <= 1) suites += 1;
  }
  return suites / (codes.length - 1);
}

function contientRangeeClavier(minuscules: string): boolean {
  return RANGEES_CLAVIER.some((rangee) => {
    for (let i = 0; i + 6 <= rangee.length; i += 1) if (minuscules.includes(rangee.slice(i, i + 6))) return true;
    return false;
  });
}

function resultat(score: Robustesse['score'], conseil: string | null, longueur: number): Robustesse {
  return { score, libelle: LIBELLES_ROBUSTESSE[score], conseil, acceptable: longueur >= LONGUEUR_MIN_MOT_DE_PASSE && score >= 2 };
}

export function evaluerRobustesse(mdp: string): Robustesse {
  const longueur = Array.from(mdp).length;
  if (longueur === 0) return resultat(0, `Choisissez au moins ${LONGUEUR_MIN_MOT_DE_PASSE} caractères.`, 0);

  const minuscules = mdp.toLowerCase();
  const lettres = minuscules.replace(/[^a-z]/g, '');
  if (COURANTS.has(lettres) || lettres === '' || new Set(mdp).size <= 2 || proportionSuites(mdp) > 0.6 || contientRangeeClavier(minuscules)) {
    return resultat(longueur >= LONGUEUR_MIN_MOT_DE_PASSE ? 1 : 0, 'Évitez les mots de passe courants, les suites (1234, azerty) et les répétitions.', longueur);
  }

  const entropie = longueur * Math.log2(tailleAlphabet(mdp));
  let score: Robustesse['score'] = entropie < 35 ? 0 : entropie < 45 ? 1 : entropie < 60 ? 2 : entropie < 80 ? 3 : 4;
  // « epicerie2026 » : un mot suivi d'une année se devine vite.
  if (/^[a-z]+[0-9]{2,4}[^a-z0-9]?$/i.test(mdp) && score > 2) score = 2;

  if (longueur < LONGUEUR_MIN_MOT_DE_PASSE) return resultat(score, `Choisissez au moins ${LONGUEUR_MIN_MOT_DE_PASSE} caractères.`, longueur);
  if (score === 4) return resultat(4, null, longueur);
  return resultat(
    score,
    longueur < 16
      ? 'Allongez-le : une phrase de 4 ou 5 mots est facile à retenir et très solide.'
      : 'Ajoutez des mots, des chiffres ou des symboles moins prévisibles.',
    longueur,
  );
}
