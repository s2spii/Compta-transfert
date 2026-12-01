/**
 * Sauvegardes automatiques locales (D-11) : un instantané par jour (après une période
 * d'inactivité, si le dernier a plus de 24 h), plus un instantané « avant restauration ». Les 7
 * plus récents instantanés quotidiens ou manuels sont conservés ; les instantanés « avant
 * restauration » sont comptés À PART (les 3 plus récents) : la rotation quotidienne ne les emporte
 * jamais (revue #9, D-16).
 *
 * Un instantané est le document de sauvegarde JSON SANS les pièces jointes (elles restent dans
 * la base ; seule l'exportation ZIP ou JSON les sauvegarde hors de l'appareil). Ces copies sont
 * dans le même navigateur : elles protègent d'une fausse manipulation, pas de la perte de
 * l'appareil. Le motif est porté par l'identifiant (`quotidien-…`, `manuel-…`,
 * `avant-restauration-…`) pour lister sans charger le contenu.
 */
import { jourLocal } from '@/domaine/dates';
import type { Instantane } from '@/domaine/types';
import { db } from '@/donnees/db';
import { construireDocument, lireDonneesBase } from './export';
import { VERSION_FORMAT_SAUVEGARDE } from './format';

export const NOMBRE_INSTANTANES_CONSERVES = 7;
/** Instantanés « avant restauration » conservés, hors rotation quotidienne. */
export const NOMBRE_INSTANTANES_AVANT_RESTAURATION = 3;
export const INTERVALLE_INSTANTANES_MS = 24 * 60 * 60 * 1000;

export const MOTIFS_INSTANTANE = ['quotidien', 'manuel', 'avant-restauration'] as const;
export type MotifInstantane = (typeof MOTIFS_INSTANTANE)[number];

export const LIBELLES_MOTIF_INSTANTANE: Record<MotifInstantane, string> = {
  quotidien: 'Automatique (quotidien)',
  manuel: 'Créé manuellement',
  'avant-restauration': 'Avant une restauration',
};

export interface ResumeInstantane {
  id: string;
  creeLe: string;
  motif: MotifInstantane;
}

export function motifInstantane(id: string): MotifInstantane {
  return MOTIFS_INSTANTANE.find((m) => id.startsWith(`${m}-`)) ?? 'quotidien';
}

/** Date (ISO) du plus récent instantané, sans charger son contenu. */
async function dateDernierInstantane(): Promise<string | undefined> {
  const [derniere] = (await db.instantanes.orderBy('creeLe').reverse().limit(1).keys()) as string[];
  return derniere;
}

async function purgerAnciens(): Promise<void> {
  const ids: string[] = await db.instantanes.orderBy('creeLe').primaryKeys();
  const avantRestauration = ids.filter((id) => motifInstantane(id) === 'avant-restauration');
  const autres = ids.filter((id) => motifInstantane(id) !== 'avant-restauration');
  const aSupprimer = [
    ...autres.slice(0, Math.max(0, autres.length - NOMBRE_INSTANTANES_CONSERVES)),
    ...avantRestauration.slice(0, Math.max(0, avantRestauration.length - NOMBRE_INSTANTANES_AVANT_RESTAURATION)),
  ];
  if (aSupprimer.length > 0) await db.instantanes.bulkDelete(aSupprimer);
}

export interface OptionsInstantane {
  maintenant?: Date;
  /** N'en crée pas si le dernier instantané a moins de cet âge (ms). */
  siPlusAncienQue?: number;
}

/**
 * Crée un instantané des données actuelles, puis purge les plus anciens. Renvoie `null` si la
 * base ne contient ni opération ni dépôt, ou si un instantané suffisamment récent existe
 * (`siPlusAncienQue`).
 *
 * La lecture se fait dans une transaction en LECTURE SEULE (vue cohérente de toutes les tables),
 * la sérialisation hors transaction, et l'écriture dans une courte transaction sur la seule
 * table `instantanes`. Une transaction en écriture sur toutes les tables bloquerait toute
 * lecture et toute saisie de l'application pendant la lecture et la sérialisation complètes
 * (plusieurs secondes avec deux ans d'historique).
 */
export async function creerInstantane(motif: MotifInstantane, options: OptionsInstantane = {}): Promise<Instantane | null> {
  const maintenant = options.maintenant ?? new Date();
  const tropRecent = async () => {
    if (options.siPlusAncienQue === undefined) return false;
    const derniere = await dateDernierInstantane();
    return derniere !== undefined && maintenant.getTime() - Date.parse(derniere) < options.siPlusAncienQue;
  };
  if (await tropRecent()) return null;
  const donnees = await lireDonneesBase({ piecesJointes: false });
  if (donnees.operations.length === 0 && donnees.depots.length === 0) return null;
  const { document } = await construireDocument(donnees, 'exclues', maintenant);
  const contenu = JSON.stringify(document);
  const instantane: Instantane = {
    id: `${motif}-${crypto.randomUUID()}`,
    creeLe: maintenant.toISOString(),
    jour: jourLocal(maintenant),
    formatVersion: VERSION_FORMAT_SAUVEGARDE,
    tailleOctets: new Blob([contenu]).size,
    contenu,
  };
  return db.transaction('rw', db.instantanes, async () => {
    // Un autre onglet a pu créer l'instantané du jour pendant la lecture.
    if (await tropRecent()) return null;
    await db.instantanes.add(instantane);
    await purgerAnciens();
    return instantane;
  });
}

/** Instantané quotidien : créé seulement si le dernier date de plus de 24 h (appelé au démarrage). */
export async function instantaneSiNecessaire(maintenant: Date = new Date()): Promise<Instantane | null> {
  return creerInstantane('quotidien', { maintenant, siPlusAncienQue: INTERVALLE_INSTANTANES_MS });
}

/** Instantanés du plus récent au plus ancien (sans leur contenu). */
export async function listerInstantanes(): Promise<ResumeInstantane[]> {
  const resultat: ResumeInstantane[] = [];
  await db.instantanes
    .orderBy('creeLe')
    .reverse()
    .eachKey((creeLe, curseur) => {
      const id = String(curseur.primaryKey);
      resultat.push({ id, creeLe: creeLe as string, motif: motifInstantane(id) });
    });
  return resultat;
}
