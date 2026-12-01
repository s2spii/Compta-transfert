/**
 * Données de calcul partagées : toutes les opérations, tous les dépôts, toutes les journées et
 * tous les lots d'import, lus UNE fois puis gardés en mémoire tant qu'aucune écriture ne les
 * modifie.
 *
 * Pourquoi : balances, récapitulatif du jour, comparaisons, alertes et totaux ont chacun besoin
 * de tout l'historique. Lu séparément par chaque hook, un historique de 50 000 opérations était
 * relu plusieurs fois à chaque ouverture d'écran et à chaque écriture (≈ 1,5 s par lecture
 * complète sur une machine modeste). Avec ce cache : une seule lecture, partagée par tous les
 * hooks et conservée d'un écran à l'autre.
 *
 * Invalidation : l'événement `storagemutated` de Dexie, émis après chaque transaction qui
 * modifie une table — y compris depuis un autre onglet (BroadcastChannel). Toute écriture
 * passe par Dexie (repositories, import, restauration, démonstration).
 *
 * Réactivité (`useLiveQuery`) : une requête réactive qui lit ce cache doit AUSSI lire la table
 * dans son propre contexte, sinon Dexie ne sait pas qu'elle en dépend. Les fonctions
 * `…PourCalcul()` le font elles-mêmes : un `count()` (quasi gratuit) enregistre la dépendance à
 * toute la table, AVANT la consultation du cache (l'événement d'invalidation, synchrone, est
 * donc déjà passé quand le cache est consulté).
 */
import Dexie from 'dexie';
import type { Depot, ImportLot, Journee, Operation } from '@/domaine/types';
import { db } from './db';

type TableCalcul = 'operations' | 'depots' | 'journees' | 'importLots';

const generations: Record<TableCalcul, number> = { operations: 0, depots: 0, journees: 0, importLots: 0 };
const caches: Partial<Record<TableCalcul, { generation: number; donnees: Promise<unknown[]> }>> = {};

function estTableCalcul(nom: string): nom is TableCalcul {
  return Object.hasOwn(generations, nom);
}

/** Clés des parties modifiées : `idb://<base>/<table>/<index>`. */
const MOTIF_PARTIE = /^idb:\/\/([^/]+)\/([^/]+)\//;

Dexie.on('storagemutated', (parties) => {
  for (const cle of Object.keys(parties)) {
    const correspondance = MOTIF_PARTIE.exec(cle);
    if (!correspondance || correspondance[1] !== db.name) continue;
    const table = correspondance[2] ?? '';
    if (estTableCalcul(table)) generations[table] += 1;
  }
});

async function lire<T>(nom: TableCalcul): Promise<T[]> {
  const table = db.table<T>(nom);
  // Dépendance enregistrée pour une éventuelle requête réactive appelante (voir l'en-tête).
  await table.count();
  const generation = generations[nom];
  const existant = caches[nom];
  if (existant && existant.generation === generation) return existant.donnees as Promise<T[]>;
  // Transaction explicite en lecture seule : le cache interne de Dexie (qui clonerait les 50 000
  // objets pour chaque requête réactive) est inutile ici, ce module en tient lieu.
  const donnees = db.transaction('r', table, () => table.toArray());
  caches[nom] = { generation, donnees };
  donnees.catch(() => {
    if (caches[nom]?.donnees === donnees) delete caches[nom];
  });
  return donnees;
}

/**
 * Toutes les opérations (tous statuts, corbeille comprise ; le domaine filtre lui-même).
 * Le tableau renvoyé est partagé : NE PAS le modifier (trier une copie).
 */
export function operationsPourCalcul(): Promise<readonly Operation[]> {
  return lire<Operation>('operations');
}

/** Tous les dépôts (partagé : ne pas modifier). */
export function depotsPourCalcul(): Promise<readonly Depot[]> {
  return lire<Depot>('depots');
}

/** Toutes les journées enregistrées (partagé : ne pas modifier). */
export function journeesPourCalcul(): Promise<readonly Journee[]> {
  return lire<Journee>('journees');
}

/** Tous les lots d'import (partagé : ne pas modifier). */
export function lotsPourCalcul(): Promise<readonly ImportLot[]> {
  return lire<ImportLot>('importLots');
}
