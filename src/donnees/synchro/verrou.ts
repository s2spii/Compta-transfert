/**
 * Exclusion de la synchronisation : un cycle (`synchroniser`) et les réécritures en masse de l'état
 * ou des tables synchronisées (activation, raccordement, déconnexion, restauration d'une
 * sauvegarde) ne s'exécutent jamais en même temps, ni dans l'onglet, ni entre onglets.
 *
 * - Entre onglets : verrou Web Locks exclusif `NOM_VERROU_SYNCHRO`, **attendu** (jamais
 *   `ifAvailable`) : une demande passe après le travail en cours, elle n'est jamais ignorée.
 * - Dans l'onglet : une file (ordre d'arrivée), qui sert aussi de repli sans `navigator.locks`
 *   (anciens navigateurs, jsdom).
 *
 * **Non réentrant** : `travail` ne doit jamais rappeler `sousVerrouSynchro`, directement ou par
 * `synchroniser()`, sinon il s'attendrait lui-même. L'ordre d'acquisition est toujours le même
 * (file de l'onglet, puis verrou Web Locks) : deux demandes ne peuvent pas s'attendre mutuellement.
 * Le planificateur ne détient donc jamais le verrou lui-même : il sonde (`verrouSynchroLibre`) puis
 * appelle `synchroniser()`, qui le prend.
 */
export const NOM_VERROU_SYNCHRO = 'compta-transfert-synchro';

let file: Promise<unknown> = Promise.resolve();
/** Travaux en cours d'exécution dans cet onglet (sonde du repli sans Web Locks). */
let enCours = 0;

const verrousNavigateur = (): LockManager | undefined => (typeof navigator !== 'undefined' ? navigator.locks : undefined);

async function executer<T>(travail: () => Promise<T>): Promise<T> {
  enCours += 1;
  try {
    return await travail();
  } finally {
    enCours -= 1;
  }
}

/** Exécute `travail` en exclusion (voir l'en-tête) ; son résultat ou son erreur est rendu tel quel. */
export function sousVerrouSynchro<T>(travail: () => Promise<T>): Promise<T> {
  const verrous = verrousNavigateur();
  const execution = file.then(() =>
    verrous ? verrous.request(NOM_VERROU_SYNCHRO, { mode: 'exclusive' }, () => executer(travail)) : executer(travail),
  );
  file = execution.catch(() => undefined);
  return execution;
}

/**
 * Vrai si aucun cycle ni réécriture ne détient le verrou à cet instant, ici ou dans un autre onglet.
 * Simple sonde, rien n'est réservé : un déclencheur automatique s'abstient plutôt que d'attendre
 * derrière un autre onglet (dont le cycle synchronise la même base).
 */
export async function verrouSynchroLibre(): Promise<boolean> {
  const verrous = verrousNavigateur();
  if (!verrous) return enCours === 0;
  return verrous.request(NOM_VERROU_SYNCHRO, { ifAvailable: true }, (verrou) => verrou !== null);
}
