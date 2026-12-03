/**
 * Restauration d'une sauvegarde sur un appareil synchronisé (spec §6.8) : le serveur fait revenir
 * tout le compte à la sauvegarde (nouvelle génération, enregistrements non audit supprimés).
 *
 * La transmission est rendue robuste par un drapeau persisté (`restaurationAPropager`) posé dans la
 * transaction de la restauration locale : tant qu'il est levé, le prochain cycle de synchronisation
 * (planificateur ou restauration suivante) refait la propagation avant tout échange.
 */
import { ErreurMetier } from '../erreurs';
import { ErreurApi } from './client';
import { lireEtatSynchro, modifierEtatSynchro } from './etat';
import { ErreurGenerationPerimee, ErreurRaccordementRequis, synchroniser } from './moteur';

export const MESSAGE_RESTAURATION_HORS_LIGNE = 'Connectez-vous à Internet : la restauration doit être transmise à vos autres appareils.';
export const MESSAGE_RESTAURATION_RACCORDEMENT = 'Terminez d’abord le raccordement de cet appareil (Paramètres › Synchronisation).';
export const MESSAGE_RESTAURATION_RECONNEXION = 'Reconnectez cet appareil (Paramètres › Synchronisation) avant de restaurer.';

/**
 * Avant toute modification locale : un cycle complet doit réussir. Sinon `ErreurMetier` et rien
 * n'est modifié. Sans synchro active, ne fait rien.
 */
export async function verifierPrealableRestauration(): Promise<boolean> {
  if (!(await lireEtatSynchro()).actif) return false;
  try {
    await synchroniser();
  } catch (e) {
    if (e instanceof ErreurRaccordementRequis || e instanceof ErreurGenerationPerimee) throw new ErreurMetier('etat_invalide', MESSAGE_RESTAURATION_RACCORDEMENT);
    if (e instanceof ErreurApi && e.statut === 401) throw new ErreurMetier('non_connecte', MESSAGE_RESTAURATION_RECONNEXION);
    if (e instanceof ErreurMetier && e.code === 'reseau') throw new ErreurMetier('reseau', MESSAGE_RESTAURATION_HORS_LIGNE);
    throw e;
  }
  return true;
}

/** Lève le drapeau « restauration à propager » (à appeler dans la transaction de restauration locale). */
export async function marquerRestaurationAPropager(): Promise<void> {
  await modifierEtatSynchro({ restaurationAPropager: true, restaurationId: crypto.randomUUID() });
}

/**
 * Après la restauration locale : lance un cycle (qui propage la restauration puis envoie).
 * Ne lève jamais : la restauration locale reste acquise, l'erreur est inscrite dans l'état et le
 * planificateur réessaiera.
 */
export async function propagerApresRestauration(): Promise<void> {
  try {
    await synchroniser();
  } catch (e) {
    const etat = await lireEtatSynchro();
    // Le cycle a déjà noté « non_connecte » ou « restauration_concurrente » : on ne les écrase pas.
    if (etat.derniereErreur === 'non_connecte' || etat.derniereErreur === 'restauration_concurrente') return;
    const enAttente = etat.restaurationAPropager && e instanceof ErreurMetier && e.code === 'reseau';
    await modifierEtatSynchro({ derniereErreur: enAttente ? 'restauration_en_attente' : e instanceof Error ? e.message : 'Erreur de synchronisation.' });
  }
}
