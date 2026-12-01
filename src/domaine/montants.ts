/**
 * Montants : conversion saisie ⇄ centimes entiers, formatage fr-FR, sommes sûres.
 *
 * Règle D-03 : tous les montants sont des entiers en centimes. Aucun flottant n'intervient
 * dans les calculs ; la conversion depuis du texte se fait chiffre par chiffre.
 */

/** Montant absolu maximal accepté à la saisie : 999 999 999,99 €. */
export const MONTANT_MAX_CENTIMES = 99_999_999_999;

export type SeparateurDecimal = ',' | '.' | 'auto';

export type ResultatMontant =
  | { readonly ok: true; readonly centimes: number }
  | { readonly ok: false; readonly erreur: string };

export interface OptionsParserMontant {
  /**
   * Séparateur décimal attendu. `auto` (défaut) : déduit du texte ; une virgule unique est
   * toujours décimale, un point unique suivi d'exactement 3 chiffres est un séparateur de milliers.
   */
  readonly separateurDecimal?: SeparateurDecimal;
}

const ESPACES_ET_APOSTROPHES = /[\s\u00a0\u202f\u2009'’]/;
const CARACTERES_AUTORISES = /^[0-9.,\s\u00a0\u202f\u2009'’]*$/;
const DEVISE_EN_TETE = /^(€|eur)\s*/i;
const DEVISE_EN_QUEUE = /\s*(€|eur)$/i;

function echec(erreur: string): ResultatMontant {
  return { ok: false, erreur };
}

function compter(texte: string, caractere: string): number {
  let n = 0;
  for (const c of texte) if (c === caractere) n++;
  return n;
}

/** Choisit le séparateur décimal en mode automatique (null = pas de partie décimale). */
function deduireSeparateurDecimal(texte: string): ',' | '.' | null {
  const virgules = compter(texte, ',');
  const points = compter(texte, '.');
  if (virgules > 0 && points > 0) {
    return texte.lastIndexOf(',') > texte.lastIndexOf('.') ? ',' : '.';
  }
  if (virgules === 1) return ',';
  if (virgules > 1) return null; // « 1,234,567 » : virgules de milliers
  if (points > 1) return null; // « 1.234.567 » : points de milliers
  if (points === 1) {
    // « 1.234 » (1 à 3 chiffres sans zéro en tête, point, 3 chiffres) : milliers à la française.
    // « 0.500 » n'est jamais un groupe de milliers : c'est 0,50.
    return /^[1-9]\d{0,2}\.\d{3}$/.test(texte) ? null : '.';
  }
  return null;
}

/** Valide et retire les séparateurs de milliers de la partie entière. */
function nettoyerPartieEntiere(partie: string, separateurMilliers: string): string | null {
  if (partie === '') return '0';
  const groupes = partie.split(new RegExp(`[${separateurMilliers === '.' ? '\\.' : separateurMilliers}\\s\\u00a0\\u202f\\u2009'’]`));
  if (groupes.some((g) => !/^\d+$/.test(g))) return null;
  if (groupes.length > 1) {
    const [premier, ...suivants] = groupes;
    // Premier groupe de 1 à 3 chiffres sans zéro en tête (« 0.500 » ou « 01.500 » ne sont pas des milliers).
    if (!premier || !/^[1-9]\d{0,2}$/.test(premier) || suivants.some((g) => g.length !== 3)) return null;
  }
  return groupes.join('');
}

/**
 * Convertit un texte saisi ou importé en centimes entiers.
 *
 * Accepte : « 1 234,56 », « 1234.5 », « 1.234,56 », « 1,234.56 », « -12 », « −12 », « +12 »,
 * « 12 € », « €12 », « 12 EUR », « (12,00) » (négatif comptable ; « (-12) » est refusé), espaces insécables et
 * apostrophes comme séparateurs de milliers. Plus de deux décimales : arrondi au centime le plus
 * proche, demi en s'éloignant de zéro (1,005 → 1,01 ; −1,005 → −1,01).
 */
export function parserMontant(texte: string, options: OptionsParserMontant = {}): ResultatMontant {
  let s = texte.trim();
  if (s === '') return echec('Montant vide');

  let negatif = false;
  let entreParentheses = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negatif = true;
    entreParentheses = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(DEVISE_EN_TETE, '').replace(DEVISE_EN_QUEUE, '').trim();
  const signe = s.charAt(0);
  if (signe === '-' || signe === '\u2212' || signe === '+') {
    // Convention comptable : « (12) » = −12. « (-12) » ou « (+12) » sont contradictoires.
    if (entreParentheses) return echec(`Montant invalide : « ${texte.trim()} » (signe entre parenthèses)`);
    if (signe !== '+') negatif = true;
    s = s.slice(1).trim();
  }
  s = s.replace(DEVISE_EN_TETE, '').replace(DEVISE_EN_QUEUE, '').trim();
  if (s === '') return echec('Montant vide');
  if (!CARACTERES_AUTORISES.test(s) || !/\d/.test(s)) {
    return echec(`Montant invalide : « ${texte.trim()} »`);
  }

  const choix = options.separateurDecimal ?? 'auto';
  const decimal = choix === 'auto' ? deduireSeparateurDecimal(s) : choix;
  const milliers = decimal === ',' ? '.' : decimal === '.' ? ',' : s.includes(',') ? ',' : '.';

  let partieEntiere = s;
  let partieDecimale = '';
  if (decimal !== null) {
    const morceaux = s.split(decimal);
    if (morceaux.length > 2) return echec(`Montant invalide : « ${texte.trim()} »`);
    partieEntiere = morceaux[0] ?? '';
    partieDecimale = morceaux[1] ?? '';
  }
  if (ESPACES_ET_APOSTROPHES.test(partieDecimale) || !/^\d*$/.test(partieDecimale)) {
    return echec(`Montant invalide : « ${texte.trim()} »`);
  }
  if (partieEntiere.trim() === '' && partieDecimale === '') {
    return echec(`Montant invalide : « ${texte.trim()} »`);
  }
  const entier = nettoyerPartieEntiere(partieEntiere.trim(), milliers);
  if (entier === null) return echec(`Montant invalide : « ${texte.trim()} »`);

  const chiffresEntiers = entier.replace(/^0+(?=\d)/, '');
  if (chiffresEntiers.length > 13) return echec('Montant trop grand');

  const deuxDecimales = (partieDecimale + '00').slice(0, 2);
  const troisieme = partieDecimale.charAt(2);
  let centimes = Number(chiffresEntiers) * 100 + Number(deuxDecimales);
  if (troisieme !== '' && troisieme >= '5') centimes += 1;

  if (centimes > MONTANT_MAX_CENTIMES) return echec('Montant trop grand');
  return { ok: true, centimes: negatif && centimes !== 0 ? -centimes : centimes };
}

/** Vrai si la valeur est un nombre entier sûr (représentation valide d'un montant en centimes). */
export function estCentimes(valeur: unknown): valeur is number {
  return typeof valeur === 'number' && Number.isSafeInteger(valeur);
}

/** Additionne des centimes en vérifiant qu'aucune valeur n'est fractionnaire ni ne déborde. */
export function sommeCentimes(valeurs: Iterable<number>): number {
  let total = 0;
  for (const v of valeurs) {
    if (!estCentimes(v)) throw new RangeError(`Valeur de centimes invalide : ${String(v)}`);
    total += v;
    if (!Number.isSafeInteger(total)) throw new RangeError('Dépassement de capacité lors de la somme des centimes');
  }
  return total;
}

/** Décompose des centimes en texte décimal exact (« -1234.56 ») sans passer par un flottant. */
function decomposer(centimes: number): { negatif: boolean; entier: string; decimales: string } {
  const negatif = centimes < 0;
  const absolu = Math.abs(centimes);
  return {
    negatif,
    entier: String(Math.trunc(absolu / 100)),
    decimales: String(absolu % 100).padStart(2, '0'),
  };
}

/**
 * Texte décimal sans séparateur de milliers : « 1234,56 », « -0,05 ».
 * Utilisé pour les exports CSV (D-10) et la pré-saisie des champs montant.
 */
export function centimesVersTexteDecimal(centimes: number, separateur: ',' | '.' = ','): string {
  const { negatif, entier, decimales } = decomposer(centimes);
  return `${negatif ? '-' : ''}${entier}${separateur}${decimales}`;
}

export interface OptionsFormatMontant {
  /** `auto` (défaut) : signe seulement si négatif ; `toujours` : « +12,00 € » (sauf zéro). */
  readonly signe?: 'auto' | 'toujours';
}

const formateurs = new Map<string, Intl.NumberFormat>();

function formateur(devise: string, signe: 'auto' | 'toujours'): Intl.NumberFormat {
  const cle = `${devise}|${signe}`;
  let f = formateurs.get(cle);
  if (!f) {
    f = new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: devise,
      signDisplay: signe === 'toujours' ? 'exceptZero' : 'auto',
    });
    formateurs.set(cle, f);
  }
  return f;
}

/**
 * Formate des centimes en montant lisible fr-FR : `formaterMontant(123456)` → « 1 234,56 € ».
 * Attention : Intl utilise des espaces fines insécables (U+202F) comme séparateur de milliers.
 */
export function formaterMontant(centimes: number, devise = 'EUR', options: OptionsFormatMontant = {}): string {
  const { negatif, entier, decimales } = decomposer(centimes);
  const texteExact = `${negatif ? '-' : ''}${entier}.${decimales}` as Intl.StringNumericLiteral;
  return formateur(devise, options.signe ?? 'auto').format(texteExact);
}
