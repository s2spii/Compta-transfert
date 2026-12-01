/**
 * Dates et jours.
 *
 * Conventions :
 * - Un horodatage (`dateHeure`, `creeLe`, …) est stocké en ISO 8601 **UTC** (`Date#toISOString()`,
 *   suffixe `Z`) : le tri lexicographique est alors chronologique (index Dexie).
 * - Un **jour** est une chaîne `YYYY-MM-DD` exprimée dans le fuseau de l'appareil.
 * - Les semaines commencent le lundi.
 */
import {
  addDays,
  addMonths,
  endOfMonth,
  endOfWeek,
  isValid,
  startOfMonth,
  startOfWeek,
  subMonths,
} from 'date-fns';

/** Jour local au format `YYYY-MM-DD`. */
export type Jour = string;

/** Intervalle de jours inclusif. */
export interface Periode {
  readonly debut: Jour;
  readonly fin: Jour;
}

const deuxChiffres = (n: number) => String(n).padStart(2, '0');

function versDate(valeur: string | Date): Date {
  const date = typeof valeur === 'string' ? new Date(valeur) : valeur;
  if (!isValid(date)) throw new RangeError(`Date invalide : ${String(valeur)}`);
  return date;
}

function dateVersJour(date: Date): Jour {
  return `${date.getFullYear()}-${deuxChiffres(date.getMonth() + 1)}-${deuxChiffres(date.getDate())}`;
}

/** Vrai si la chaîne est un jour `YYYY-MM-DD` existant dans le calendrier. */
export function estJourValide(jour: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(jour);
  if (!m) return false;
  const [annee, mois, j] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(annee, mois - 1, j);
  return date.getFullYear() === annee && date.getMonth() === mois - 1 && date.getDate() === j;
}

/** Convertit un jour en `Date` à minuit local. */
export function jourVersDate(jour: Jour): Date {
  if (!estJourValide(jour)) throw new RangeError(`Date invalide : ${jour}`);
  const [annee, mois, j] = jour.split('-').map(Number) as [number, number, number];
  return new Date(annee, mois - 1, j);
}

/** Jour local (fuseau de l'appareil) d'un horodatage ISO ou d'une `Date`. */
export function jourLocal(dateIso: string | Date): Jour {
  return dateVersJour(versDate(dateIso));
}

/** Jour local courant. */
export function aujourdhui(maintenant: Date = new Date()): Jour {
  return dateVersJour(maintenant);
}

/** Horodatage courant en ISO UTC. */
export function maintenantIso(maintenant: Date = new Date()): string {
  return maintenant.toISOString();
}

/** Ramène un horodatage quelconque (avec ou sans décalage) en ISO UTC normalisé. */
export function normaliserDateHeure(valeur: string | Date): string {
  return versDate(valeur).toISOString();
}

/** Combine un jour et une heure locaux (`HH:mm` ou `HH:mm:ss`) en horodatage ISO UTC. */
export function dateHeureLocaleVersIso(jour: Jour, heure: string): string {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(heure.trim());
  if (!m) throw new RangeError(`Heure invalide : ${heure}`);
  const date = jourVersDate(jour);
  date.setHours(Number(m[1]), Number(m[2]), Number(m[3] ?? 0), 0);
  return date.toISOString();
}

/** Ajoute (ou retire si négatif) un nombre de jours calendaires. */
export function decalerJour(jour: Jour, nombreJours: number): Jour {
  return dateVersJour(addDays(jourVersDate(jour), nombreJours));
}

/** J-1. */
export function veille(jour: Jour): Jour {
  return decalerJour(jour, -1);
}

/** J-7 : même jour de la semaine précédente. */
export function memeJourSemainePrecedente(jour: Jour): Jour {
  return decalerJour(jour, -7);
}

/** M-1 : même quantième le mois précédent (calé sur le dernier jour du mois si besoin). */
export function memeJourMoisPrecedent(jour: Jour): Jour {
  return dateVersJour(subMonths(jourVersDate(jour), 1));
}

/** Décale d'un nombre de mois (calé sur le dernier jour si besoin). */
export function decalerMois(jour: Jour, nombreMois: number): Jour {
  return dateVersJour(addMonths(jourVersDate(jour), nombreMois));
}

export function debutSemaine(jour: Jour): Jour {
  return dateVersJour(startOfWeek(jourVersDate(jour), { weekStartsOn: 1 }));
}

export function finSemaine(jour: Jour): Jour {
  return dateVersJour(endOfWeek(jourVersDate(jour), { weekStartsOn: 1 }));
}

export function debutMois(jour: Jour): Jour {
  return dateVersJour(startOfMonth(jourVersDate(jour)));
}

export function finMois(jour: Jour): Jour {
  return dateVersJour(endOfMonth(jourVersDate(jour)));
}

/** Clé de mois `YYYY-MM`. */
export function cleMois(jour: Jour): string {
  return jour.slice(0, 7);
}

/** Liste des jours de `debut` à `fin` inclus (vide si `fin < debut`). */
export function joursEntre(debut: Jour, fin: Jour): Jour[] {
  const jours: Jour[] = [];
  for (let j = debut; j <= fin; j = decalerJour(j, 1)) jours.push(j);
  return jours;
}

/** Heure locale `HH:mm` d'un horodatage. */
export function heureLocale(dateIso: string | Date): string {
  const d = versDate(dateIso);
  return `${deuxChiffres(d.getHours())}:${deuxChiffres(d.getMinutes())}`;
}

/** Vrai si l'horodatage est postérieur à `maintenant`. */
export function estDansLeFutur(dateIso: string, maintenant: Date = new Date()): boolean {
  return versDate(dateIso).getTime() > maintenant.getTime();
}

export type StyleJour = 'court' | 'long' | 'complet' | 'abrege';

const formateursJour: Record<Exclude<StyleJour, 'court'>, Intl.DateTimeFormat> = {
  long: new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }),
  complet: new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
  abrege: new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }),
};

/**
 * Formate un jour : `court` « 01/12/2026 », `long` « 1 décembre 2026 »,
 * `complet` « mardi 1 décembre 2026 », `abrege` « mar. 1 déc. ».
 */
export function formaterJour(jour: Jour, style: StyleJour = 'court'): string {
  if (style === 'court') {
    if (!estJourValide(jour)) throw new RangeError(`Date invalide : ${jour}`);
    const [a, m, j] = jour.split('-');
    return `${j}/${m}/${a}`;
  }
  return formateursJour[style].format(jourVersDate(jour));
}

/** `JJ/MM/AAAA HH:mm` en heure locale (format des exports, D-10). */
export function formaterDateHeure(dateIso: string | Date): string {
  const d = versDate(dateIso);
  return `${formaterJour(dateVersJour(d))} ${heureLocale(d)}`;
}

/** `HH:mm` en heure locale. */
export function formaterHeure(dateIso: string | Date): string {
  return heureLocale(dateIso);
}

/** Nom du mois et année : « décembre 2026 ». */
export function formaterMois(jourOuCle: string): string {
  const jour = jourOuCle.length === 7 ? `${jourOuCle}-01` : jourOuCle;
  return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(jourVersDate(jour));
}

export const PERIODES_PREDEFINIES = [
  'aujourdhui',
  'hier',
  '7jours',
  '30jours',
  'semaine',
  'semainePrecedente',
  'mois',
  'moisPrecedent',
] as const;
export type PeriodePredefinie = (typeof PERIODES_PREDEFINIES)[number];

export const LIBELLES_PERIODE: Record<PeriodePredefinie, string> = {
  aujourdhui: "Aujourd'hui",
  hier: 'Hier',
  '7jours': '7 derniers jours',
  '30jours': '30 derniers jours',
  semaine: 'Cette semaine',
  semainePrecedente: 'Semaine précédente',
  mois: 'Ce mois-ci',
  moisPrecedent: 'Mois précédent',
};

/** Bornes (inclusives) d'une période usuelle relative à `maintenant`. */
export function periodePredefinie(nom: PeriodePredefinie, maintenant: Date = new Date()): Periode {
  const j = aujourdhui(maintenant);
  switch (nom) {
    case 'aujourdhui':
      return { debut: j, fin: j };
    case 'hier': {
      const h = veille(j);
      return { debut: h, fin: h };
    }
    case '7jours':
      return { debut: decalerJour(j, -6), fin: j };
    case '30jours':
      return { debut: decalerJour(j, -29), fin: j };
    case 'semaine':
      return { debut: debutSemaine(j), fin: finSemaine(j) };
    case 'semainePrecedente': {
      const s = decalerJour(debutSemaine(j), -7);
      return { debut: s, fin: finSemaine(s) };
    }
    case 'mois':
      return { debut: debutMois(j), fin: finMois(j) };
    case 'moisPrecedent': {
      const m = decalerMois(debutMois(j), -1);
      return { debut: m, fin: finMois(m) };
    }
  }
}
