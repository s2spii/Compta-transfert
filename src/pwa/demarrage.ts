/**
 * Tâches lancées une fois au démarrage de l'application (D-11) :
 * - suivi global des écritures + avertissement avant de fermer l'onglet pendant une écriture ;
 * - demande de stockage persistant (premier lancement) ;
 * - instantané quotidien local, en tâche de fond, après une minute sans interaction (ou quand
 *   l'onglet passe en arrière-plan) : il relit toute la base, ce qui ne doit ni ralentir
 *   l'ouverture du premier écran ni concurrencer une saisie ; le module de sauvegarde est
 *   chargé à la demande pour ne pas alourdir le démarrage.
 *
 * Le middleware de suivi est installé dès l'import de ce module, avant la première ouverture
 * de la base (Dexie l'ouvre à la première requête, au premier rendu).
 */
import { db } from '@/donnees/db';
import { installerSuiviEcritures, protegerFermeture } from './ecrituresEnCours';
import { demanderStockagePersistantAuPremierLancement } from './stockage';

installerSuiviEcritures(db);

let dejaLance = false;

/** Délai sans interaction de l'utilisateur avant de lancer l'instantané quotidien. */
export const INACTIVITE_AVANT_INSTANTANE_MS = 60_000;

const EVENEMENTS_ACTIVITE = ['pointerdown', 'keydown', 'input', 'wheel', 'touchstart'] as const;

function quandInactif(tache: () => void): void {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(tache, { timeout: 5000 });
  else window.setTimeout(tache, 1500);
}

/**
 * Lance `tache` une seule fois, après `delaiMs` sans interaction (toute frappe ou tout clic
 * relance l'attente), ou dès que l'onglet passe en arrière-plan. Renvoie la fonction d'annulation.
 */
export function apresInactivite(tache: () => void, delaiMs: number): () => void {
  let minuterie: ReturnType<typeof setTimeout> | undefined;
  let termine = false;
  const arreter = () => {
    termine = true;
    clearTimeout(minuterie);
    for (const evenement of EVENEMENTS_ACTIVITE) window.removeEventListener(evenement, relancer, true);
    document.removeEventListener('visibilitychange', surVisibilite);
  };
  const lancer = () => {
    if (termine) return;
    arreter();
    tache();
  };
  function relancer() {
    clearTimeout(minuterie);
    minuterie = setTimeout(lancer, delaiMs);
  }
  function surVisibilite() {
    if (document.visibilityState === 'hidden') lancer();
  }
  for (const evenement of EVENEMENTS_ACTIVITE) window.addEventListener(evenement, relancer, { capture: true, passive: true });
  document.addEventListener('visibilitychange', surVisibilite);
  relancer();
  return arreter;
}

/** Idempotent (le double montage de React en développement ne relance rien). */
export function lancerTachesDemarrage(): void {
  if (dejaLance) return;
  dejaLance = true;
  protegerFermeture();
  void demanderStockagePersistantAuPremierLancement().catch((e: unknown) => console.warn('Stockage persistant non demandé', e));
  apresInactivite(
    () =>
      quandInactif(() => {
        import('@/sauvegarde/instantanes')
          .then((m) => m.instantaneSiNecessaire())
          .catch((e: unknown) => console.warn('Instantané quotidien non créé', e));
      }),
    INACTIVITE_AVANT_INSTANTANE_MS,
  );
}
