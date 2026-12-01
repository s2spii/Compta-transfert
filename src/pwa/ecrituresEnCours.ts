/**
 * Suivi global des écritures IndexedDB en cours (D-11, prévention de la perte de données).
 *
 * Un middleware Dexie (DBCore) compte les transactions en écriture ouvertes ; tant qu'il en
 * reste, `protegerFermeture()` demande confirmation avant de fermer ou recharger l'onglet.
 * Le gestionnaire `beforeunload` n'est posé QUE pendant une écriture (sinon il désactiverait
 * le cache « retour arrière » de certains navigateurs).
 */
import type { Dexie } from 'dexie';

const NOM_MIDDLEWARE = 'compta-transfert:suivi-ecritures';

let enCours = 0;
const abonnes = new Set<() => void>();

function notifier(): void {
  for (const rappel of abonnes) rappel();
}

/** Nombre de transactions en écriture non terminées. */
export function nombreEcrituresEnCours(): number {
  return enCours;
}

/** S'abonne aux changements du nombre d'écritures en cours. Renvoie la fonction de désabonnement. */
export function abonnerEcritures(rappel: () => void): () => void {
  abonnes.add(rappel);
  return () => abonnes.delete(rappel);
}

/** Transaction IndexedDB native (ou équivalente) : on peut écouter sa fin. */
function estCibleEvenements(valeur: unknown): valeur is Pick<EventTarget, 'addEventListener'> {
  return typeof (valeur as { addEventListener?: unknown } | null)?.addEventListener === 'function';
}

/**
 * Installe le middleware de suivi sur une base Dexie (à appeler avant son ouverture). La
 * transaction IndexedDB est créée par Dexie à la première requête : c'est alors qu'elle est comptée.
 */
export function installerSuiviEcritures(base: Dexie): void {
  base.use({
    stack: 'dbcore',
    name: NOM_MIDDLEWARE,
    create: (coeur) => ({
      ...coeur,
      transaction(tables, mode, options) {
        const transaction = coeur.transaction(tables, mode, options);
        if (mode === 'readwrite' && estCibleEvenements(transaction)) {
          enCours += 1;
          notifier();
          let termine = false;
          const terminer = () => {
            if (termine) return;
            termine = true;
            enCours = Math.max(0, enCours - 1);
            notifier();
          };
          transaction.addEventListener('complete', terminer);
          transaction.addEventListener('abort', terminer);
          transaction.addEventListener('error', terminer);
        }
        return transaction;
      },
    }),
  });
}

function avertir(evenement: BeforeUnloadEvent): void {
  evenement.preventDefault();
  // Anciens navigateurs : une valeur de retour non vide déclenche l'avertissement.
  evenement.returnValue = '';
}

/** Avertit avant de quitter l'onglet tant qu'une écriture est en cours. Renvoie la fonction d'arrêt. */
export function protegerFermeture(): () => void {
  let pose = false;
  const synchroniser = () => {
    const doitPoser = enCours > 0;
    if (doitPoser === pose) return;
    pose = doitPoser;
    if (doitPoser) window.addEventListener('beforeunload', avertir);
    else window.removeEventListener('beforeunload', avertir);
  };
  const desabonner = abonnerEcritures(synchroniser);
  synchroniser();
  return () => {
    desabonner();
    window.removeEventListener('beforeunload', avertir);
  };
}
