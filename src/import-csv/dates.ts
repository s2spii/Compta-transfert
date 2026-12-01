/**
 * Lecture des dates et heures d'un fichier importé (date-fns `parse`, heure locale de l'appareil).
 *
 * `formatDate` d'un profil est un format date-fns (`dd/MM/yyyy HH:mm`) ; plusieurs formats peuvent
 * être proposés séparés par « | ». Tolérances : heure absente, secondes non prévues, ISO 8601 complet.
 */
import { isValid, parse } from 'date-fns';

export interface Heure {
  heures: number;
  minutes: number;
  secondes: number;
}

/** Formats proposés dans l'interface et essayés par la suggestion (ordre = priorité). */
export const FORMATS_DATE_COURANTS: readonly string[] = [
  'dd/MM/yyyy HH:mm:ss',
  'dd/MM/yyyy HH:mm',
  'dd/MM/yyyy',
  'dd-MM-yyyy HH:mm:ss',
  'dd-MM-yyyy HH:mm',
  'dd-MM-yyyy',
  'dd.MM.yyyy HH:mm:ss',
  'dd.MM.yyyy HH:mm',
  'dd.MM.yyyy',
  'yyyy-MM-dd HH:mm:ss',
  'yyyy-MM-dd HH:mm',
  'yyyy-MM-dd',
  "yyyy-MM-dd'T'HH:mm:ss",
  'yyyy/MM/dd HH:mm:ss',
  'yyyy/MM/dd HH:mm',
  'yyyy/MM/dd',
  'dd/MM/yy HH:mm',
  'dd/MM/yy',
  'MM/dd/yyyy HH:mm:ss',
  'MM/dd/yyyy HH:mm',
  'MM/dd/yyyy h:mm a',
  'MM/dd/yyyy',
];

const ISO_COMPLET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const ANNEE_MIN = 1900;
const ANNEE_MAX = 2199;

function dateValide(d: Date): boolean {
  return isValid(d) && d.getFullYear() >= ANNEE_MIN && d.getFullYear() <= ANNEE_MAX;
}

function essayer(texte: string, format: string, reference: Date): Date | null {
  const d = parse(texte, format, reference);
  return dateValide(d) ? d : null;
}

/** Variantes tolérées d'un format : sans la partie heure, ou avec des secondes. */
function variantes(format: string): string[] {
  const resultat = [format];
  const debutHeure = format.search(/[Hh]/);
  if (debutHeure > 0) resultat.push(format.slice(0, debutHeure).replace(/[\s'T]+$/, ''));
  if (/mm/.test(format) && !/ss/.test(format) && debutHeure > 0) resultat.push(format.replace('mm', 'mm:ss'));
  return resultat;
}

/** Lit une date selon le(s) format(s) du profil ; `null` si illisible. */
export function parserDateImport(texte: string, formatDate: string, reference: Date = new Date()): Date | null {
  const valeur = texte.trim();
  if (valeur === '') return null;
  for (const format of formatDate.split('|').map((f) => f.trim()).filter(Boolean)) {
    for (const variante of variantes(format)) {
      const d = essayer(valeur, variante, reference);
      if (d) return d;
    }
  }
  if (ISO_COMPLET.test(valeur)) {
    const d = new Date(valeur);
    if (dateValide(d)) return d;
  }
  return null;
}

const HEURE = /^(\d{1,2})\s*[:hH]\s*(\d{2})?(?::(\d{2}))?\s*([aApP][mM])?$/;

/** Lit une heure (« 14:05 », « 9:05:30 », « 14h05 », « 14h », « 2:05 PM ») ; `null` si invalide. */
export function parserHeure(texte: string): Heure | null {
  const m = HEURE.exec(texte.trim());
  if (!m) return null;
  let heures = Number(m[1]);
  const minutes = Number(m[2] ?? 0);
  const secondes = Number(m[3] ?? 0);
  const meridien = m[4]?.toLowerCase();
  if (meridien) {
    if (heures < 1 || heures > 12) return null;
    if (meridien === 'am' && heures === 12) heures = 0;
    if (meridien === 'pm' && heures !== 12) heures += 12;
  }
  if (heures > 23 || minutes > 59 || secondes > 59) return null;
  return { heures, minutes, secondes };
}

/** Premier format courant qui lit TOUTES les valeurs (sans tolérance), ou `null`. */
export function suggererFormatDate(valeurs: readonly string[], reference: Date = new Date()): string | null {
  const nonVides = valeurs.map((v) => v.trim()).filter(Boolean);
  if (nonVides.length === 0) return null;
  return FORMATS_DATE_COURANTS.find((format) => nonVides.every((v) => essayer(v, format, reference) !== null)) ?? null;
}

const JETONS: Record<string, string> = {
  yyyy: 'aaaa',
  yy: 'aa',
  MM: 'mm',
  M: 'm',
  dd: 'jj',
  d: 'j',
  HH: 'hh',
  H: 'h',
  hh: 'hh',
  h: 'h',
  mm: 'mm',
  ss: 'ss',
  a: 'AM/PM',
  '|': ' ou ',
};

/** Notation française d'un format date-fns : « dd/MM/yyyy HH:mm » → « jj/mm/aaaa hh:mm ». */
export function formatDateLisible(format: string): string {
  return format.replace(/yyyy|yy|MM|M|dd|d|HH|H|hh|h|mm|ss|a|'([^']*)'|\|/g, (jeton, litteral: string | undefined) =>
    litteral !== undefined ? litteral : (JETONS[jeton] ?? jeton),
  );
}
