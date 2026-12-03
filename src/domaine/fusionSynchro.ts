/**
 * Règles de fusion de la synchronisation : qui gagne en cas de modification concurrente, comment
 * recoller deux versions d'une journée, quels paramètres circulent entre appareils.
 * Module pur, comme le reste du domaine.
 */
import type { EvenementJournee, Journee, Parametres } from './types';

export type Gagnant = 'local' | 'distant';

interface Datee {
  modifieLe: string;
  version?: number | undefined;
}

/**
 * `modifieLe` le plus récent, puis `version` la plus grande ; égalité complète : le distant gagne
 * (le serveur fait référence, donc le résultat est identique des deux côtés).
 */
export function choisirGagnant(local: Datee, distant: Datee): Gagnant {
  if (local.modifieLe !== distant.modifieLe) return local.modifieLe > distant.modifieLe ? 'local' : 'distant';
  const vl = local.version ?? 0;
  const vd = distant.version ?? 0;
  return vl > vd ? 'local' : 'distant';
}

function derniereDate(j: Journee): string {
  return j.historique.reduce((max, e) => (e.le > max ? e.le : max), '');
}

/**
 * Version dont `fusionnerJournees(a, b)` reprend statut, montants figés et balances : celle dont
 * le dernier événement est le plus récent, à défaut celle que désigne `choisirGagnant(a, b)`.
 */
export function versionRetenueJournee(a: Journee, b: Journee): 'a' | 'b' {
  const da = derniereDate(a);
  const db = derniereDate(b);
  if (da !== db) return da > db ? 'a' : 'b';
  return choisirGagnant(a, b) === 'local' ? 'a' : 'b';
}

/**
 * Recolle deux versions d'une même journée : historique en union (dédoublonné par action, date,
 * auteur) et trié ; le reste suit la version dont le dernier événement est le plus récent, à
 * défaut celle dont `modifieLe` est le plus récent.
 */
export function fusionnerJournees(a: Journee, b: Journee): Journee {
  const parCle = new Map<string, EvenementJournee>();
  for (const e of [...a.historique, ...b.historique]) {
    const cle = `${e.action}|${e.le}|${e.par}`;
    if (!parCle.has(cle)) parCle.set(cle, e);
  }
  const historique = [...parCle.values()].sort((x, y) => (x.le < y.le ? -1 : x.le > y.le ? 1 : 0));
  const base = versionRetenueJournee(a, b) === 'a' ? a : b;

  return {
    ...base,
    historique,
    version: Math.max(a.version, b.version) + 1,
    modifieLe: a.modifieLe > b.modifieLe ? a.modifieLe : b.modifieLe,
  };
}

/** Réglages partagés entre appareils ; le reste (nom du poste, PIN, dernière sauvegarde) est local. */
export const CHAMPS_PARAMETRES_SYNCHRONISES = [
  'deviseParDefaut',
  'fraisDansBalance',
  'depotsReduisentBalance',
  'seuilMontantInhabituelCentimes',
  'seuilSoldeNegatifCentimes',
  'toleranceEcartCentimes',
  'fenetreDoublonMinutes',
  'rappelSauvegardeJours',
] as const;

export type ParametresSynchronises = Pick<Parametres, (typeof CHAMPS_PARAMETRES_SYNCHRONISES)[number]> & {
  modifieLe: string;
};

export function extraireParametresSynchronises(p: Parametres): ParametresSynchronises {
  return {
    deviseParDefaut: p.deviseParDefaut,
    fraisDansBalance: p.fraisDansBalance,
    depotsReduisentBalance: p.depotsReduisentBalance,
    seuilMontantInhabituelCentimes: p.seuilMontantInhabituelCentimes,
    seuilSoldeNegatifCentimes: p.seuilSoldeNegatifCentimes,
    toleranceEcartCentimes: p.toleranceEcartCentimes,
    fenetreDoublonMinutes: p.fenetreDoublonMinutes,
    rappelSauvegardeJours: p.rappelSauvegardeJours,
    modifieLe: p.modifieLe,
  };
}

/** Applique les réglages distants en gardant `nomPoste`, `verrouillage` et `derniereSauvegardeLe`. */
export function appliquerParametresSynchronises(local: Parametres, distant: ParametresSynchronises): Parametres {
  // Copie champ par champ : un payload distant déchiffré peut porter des clés étrangères.
  const retenus: Partial<Parametres> = {};
  for (const cle of CHAMPS_PARAMETRES_SYNCHRONISES) Object.assign(retenus, { [cle]: distant[cle] });
  return {
    ...local,
    ...retenus,
    modifieLe: distant.modifieLe,
    version: local.version + 1,
  };
}

/** Horodatage d'un enregistrement quelconque : `modifieLe`, sinon `creeLe`, sinon `horodatage`. */
export function horodatageEnregistrement(valeur: Record<string, unknown>): string {
  for (const cle of ['modifieLe', 'creeLe', 'horodatage']) {
    const v = valeur[cle];
    if (typeof v === 'string') return v;
  }
  return '';
}
