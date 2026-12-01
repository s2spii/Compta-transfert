/**
 * Sauvegardes automatiques locales (D-11) : un instantané par jour (au démarrage si le dernier
 * a plus de 24 h), plus un instantané « avant restauration » ; les 7 plus récents sont conservés.
 *
 * Un instantané est le document de sauvegarde JSON SANS les pièces jointes (elles restent dans
 * la base ; seule l'exportation ZIP ou JSON les sauvegarde hors de l'appareil). Ces copies sont
 * dans le même navigateur : elles protègent d'une fausse manipulation, pas de la perte de
 * l'appareil. Le motif est porté par l'identifiant (`quotidien-…`, `manuel-…`,
 * `avant-restauration-…`) pour lister sans charger le contenu.
 */
import { jourLocal } from '@/domaine/dates';
import type { Instantane } from '@/domaine/types';
import { db, TABLES } from '@/donnees/db';
import { construireDocument, lireDonneesBase } from './export';
import { VERSION_FORMAT_SAUVEGARDE } from './format';

export const NOMBRE_INSTANTANES_CONSERVES = 7;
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
  const ids = await db.instantanes.orderBy('creeLe').primaryKeys();
  const excedent = ids.length - NOMBRE_INSTANTANES_CONSERVES;
  if (excedent > 0) await db.instantanes.bulkDelete(ids.slice(0, excedent));
}

export interface OptionsInstantane {
  maintenant?: Date;
  /** N'en crée pas si le dernier instantané a moins de cet âge (ms). */
  siPlusAncienQue?: number;
}

/**
 * Crée un instantané des données actuelles (une seule transaction : lecture cohérente, écriture,
 * purge des plus anciens). Renvoie `null` si la base ne contient ni opération ni dépôt, ou si
 * un instantané suffisamment récent existe (`siPlusAncienQue`).
 */
export async function creerInstantane(motif: MotifInstantane, options: OptionsInstantane = {}): Promise<Instantane | null> {
  const maintenant = options.maintenant ?? new Date();
  return db.transaction('rw', TABLES.map((t) => db.table(t)), async () => {
    if (options.siPlusAncienQue !== undefined) {
      const derniere = await dateDernierInstantane();
      if (derniere !== undefined && maintenant.getTime() - Date.parse(derniere) < options.siPlusAncienQue) return null;
    }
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
