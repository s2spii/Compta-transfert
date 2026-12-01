/**
 * Tâches lancées une fois au démarrage de l'application (D-11) :
 * - suivi global des écritures + avertissement avant de fermer l'onglet pendant une écriture ;
 * - demande de stockage persistant (premier lancement) ;
 * - instantané quotidien local, en tâche de fond (quand le navigateur est inactif) ; le module
 *   de sauvegarde est chargé à la demande pour ne pas alourdir le démarrage.
 *
 * Le middleware de suivi est installé dès l'import de ce module, avant la première ouverture
 * de la base (Dexie l'ouvre à la première requête, au premier rendu).
 */
import { db } from '@/donnees/db';
import { installerSuiviEcritures, protegerFermeture } from './ecrituresEnCours';
import { demanderStockagePersistantAuPremierLancement } from './stockage';

installerSuiviEcritures(db);

let dejaLance = false;

function quandInactif(tache: () => void): void {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(tache, { timeout: 5000 });
  else window.setTimeout(tache, 1500);
}

/** Idempotent (le double montage de React en développement ne relance rien). */
export function lancerTachesDemarrage(): void {
  if (dejaLance) return;
  dejaLance = true;
  protegerFermeture();
  void demanderStockagePersistantAuPremierLancement().catch((e: unknown) => console.warn('Stockage persistant non demandé', e));
  quandInactif(() => {
    import('@/sauvegarde/instantanes')
      .then((m) => m.instantaneSiNecessaire())
      .catch((e: unknown) => console.warn('Instantané quotidien non créé', e));
  });
}
