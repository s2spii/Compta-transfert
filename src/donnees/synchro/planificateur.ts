/**
 * Planificateur de la synchronisation automatique (déclencheurs, anti-rebond, un seul cycle à la
 * fois) et état d'exécution observable. Aucune dépendance à l'interface (`@/ui`, `@/pages`).
 *
 * L'exclusion entre onglets est assurée par `synchroniser()` lui-même (verrou attendu, voir
 * `verrou.ts`). Le planificateur ne détient jamais ce verrou (il s'attendrait lui-même) : il garde
 * son drapeau « un cycle à la fois » dans l'onglet et, pour un déclencheur automatique, sonde le
 * verrou pour s'abstenir pendant le cycle d'un autre onglet.
 */
import Dexie from 'dexie';
import { db } from '../db';
import { ErreurReseau } from './client';
import { lireEtatSynchro, modifierEtatSynchro } from './etat';
import { synchroniser, type ResultatSynchro } from './moteur';
import { verrouSynchroLibre } from './verrou';

export const DELAI_ANTI_REBOND_MS = 3_000;
export const INTERVALLE_SYNCHRO_MS = 5 * 60_000;

export interface ExecutionSynchro {
  enCours: boolean;
  erreur: string | null;
  recus: number;
  envoyes: number;
}

let execution: ExecutionSynchro = { enCours: false, erreur: null, recus: 0, envoyes: 0 };
const abonnes = new Set<(e: ExecutionSynchro) => void>();
let drapeauEnCours = false;
/** Cycle en cours dans cet onglet (ne rejette jamais) : une demande qui ne doit pas être ignorée l'attend. */
let cycleCourant: Promise<unknown> | null = null;
/** Un déclencheur automatique est arrivé pendant un cycle : un cycle de rattrapage suivra. */
let rattrapage: (() => Promise<unknown>) | null = null;

function publier(modifs: Partial<ExecutionSynchro>): void {
  execution = { ...execution, ...modifs };
  for (const rappel of [...abonnes]) rappel(execution);
}

/** Observe l'exécution (cycle en cours, dernière erreur, progression) ; appelé aussitôt avec l'état courant. */
export function abonnerExecution(rappel: (e: ExecutionSynchro) => void): () => void {
  abonnes.add(rappel);
  rappel(execution);
  return () => {
    abonnes.delete(rappel);
  };
}

const horsLigne = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/**
 * Un cycle, si les conditions sont réunies ; `null` sinon. Ne lève jamais : l'erreur est
 * enregistrée dans l'état observable.
 */
function lancerCycle(automatique: boolean, fonction: () => Promise<unknown>): Promise<unknown> {
  if (drapeauEnCours) {
    if (automatique) rattrapage = fonction;
    return Promise.resolve(null);
  }
  if (horsLigne()) return Promise.resolve(null);
  drapeauEnCours = true;
  // `executerCycle` atteint toujours un `await` avant son `finally` : l'affectation précède sa fin.
  const cycle = executerCycle(automatique, fonction);
  cycleCourant = cycle;
  return cycle;
}

async function executerCycle(automatique: boolean, fonction: () => Promise<unknown>): Promise<unknown> {
  try {
    const etat = await lireEtatSynchro();
    if (!etat.actif || etat.raccordement !== 'fait') return null;
    // Session expirée : on ne harcèle pas le serveur ; seule la demande manuelle réessaie.
    if (automatique && etat.derniereErreur === 'non_connecte') return null;
    // Un autre onglet synchronise déjà la même base : un déclencheur automatique s'abstient ; une
    // demande explicite attend son tour (le verrou est pris et attendu par `synchroniser()`).
    if (automatique && !(await verrouSynchroLibre())) return null;
    publier({ enCours: true, recus: 0, envoyes: 0 });
    try {
      const r = await fonction();
      publier({ erreur: null });
      return r;
    } catch (erreur) {
      publier({ erreur: erreur instanceof Error ? erreur.message : 'Échec de la synchronisation.' });
      return null;
    } finally {
      publier({ enCours: false });
    }
  } catch (erreur) {
    publier({ erreur: erreur instanceof Error ? erreur.message : 'Échec de la synchronisation.' });
    return null;
  } finally {
    drapeauEnCours = false;
    cycleCourant = null;
    const suite = rattrapage;
    rattrapage = null;
    // Un seul cycle de rattrapage, quel que soit le nombre de déclencheurs ignorés ; les gardes
    // (actif, raccordement, hors ligne, session) sont réévaluées par `lancerCycle`.
    if (suite) void lancerCycle(true, suite);
  }
}

const cycleReel = () => synchroniser({ progression: (p) => publier({ recus: p.recus, envoyes: p.envoyes }) });

/** « Synchroniser maintenant » : `null` si aucun cycle n'a pu s'exécuter ; ne lève jamais. */
export async function demanderSynchro(): Promise<ResultatSynchro | null> {
  return (await lancerCycle(false, cycleReel)) as ResultatSynchro | null;
}

/**
 * Note dans l'état local l'erreur de la synchronisation qui suit un parcours du compte. Une panne
 * réseau n'est pas notée (les déclencheurs la reprennent) ; une session expirée ou un raccordement
 * à choisir, déjà notés par le moteur, ne sont pas écrasés.
 */
async function noterErreurApresCompte(erreur: unknown): Promise<void> {
  if (erreur instanceof ErreurReseau) return;
  const etat = await lireEtatSynchro();
  if (etat.derniereErreur === 'non_connecte' || etat.raccordement !== 'fait') return;
  await modifierEtatSynchro({ derniereErreur: erreur instanceof Error ? erreur.message : 'Erreur de synchronisation.' });
}

/**
 * Synchronisation qui suit un parcours du compte (création, connexion, raccordement, mot de passe
 * réinitialisé) : elle passe par le planificateur, donc la progression s'affiche dans Paramètres ›
 * Synchronisation (spec §6.7) et le dialogue du parcours peut se fermer sans l'attendre. Jamais
 * ignorée : un cycle déjà en cours dans l'onglet (il a pu lire l'état d'avant le parcours) est
 * attendu, puis un cycle est lancé. Ne lève jamais : une erreur autre que réseau est aussi notée
 * dans l'état local, le parcours étant déjà acquis côté serveur. `synchroniser` : tests seulement.
 */
export async function demanderSynchroApresCompte(options: { synchroniser?: () => Promise<unknown> } = {}): Promise<void> {
  const fonction = options.synchroniser ?? cycleReel;
  while (cycleCourant) await cycleCourant;
  await lancerCycle(false, async () => {
    try {
      return await fonction();
    } catch (erreur) {
      await noterErreurApresCompte(erreur);
      throw erreur;
    }
  });
}

const MOTIF_PARTIE = /^idb:\/\/([^/]+)\/([^/]+)\//;

function tableModifiee(parties: Record<string, unknown>, table: string): boolean {
  return Object.keys(parties).some((cle) => {
    const m = MOTIF_PARTIE.exec(cle);
    return m !== null && m[1] === db.name && m[2] === table;
  });
}

/**
 * Démarre les déclencheurs (démarrage, retour au premier plan, focus, retour en ligne, écriture
 * locale avec anti-rebond, toutes les 5 min si visible). Sans effet tant que la synchro est
 * inactive. Renvoie la fonction qui retire écouteurs et minuteries.
 */
export function demarrerSynchroAutomatique(options: { synchroniser?: () => Promise<unknown> } = {}): () => void {
  const fonction = options.synchroniser ?? cycleReel;
  let arrete = false;
  const cycle = () => {
    if (!arrete) void lancerCycle(true, fonction);
  };
  const visible = () => document.visibilityState === 'visible';

  const auVisible = () => {
    if (visible()) cycle();
  };
  document.addEventListener('visibilitychange', auVisible);
  window.addEventListener('focus', cycle);
  window.addEventListener('online', cycle);

  const intervalle = setInterval(() => {
    if (visible()) cycle();
  }, INTERVALLE_SYNCHRO_MS);

  let antiRebond: ReturnType<typeof setTimeout> | undefined;
  let etaitActif: boolean | null = null;
  const surMutation = (parties: Record<string, unknown>) => {
    if (tableModifiee(parties, 'outbox')) {
      void db.outbox.count().then((n) => {
        if (arrete || n === 0) return;
        clearTimeout(antiRebond);
        antiRebond = setTimeout(cycle, DELAI_ANTI_REBOND_MS);
      });
    }
    if (tableModifiee(parties, 'synchro')) {
      // Activation de la synchro (connexion, raccordement) : premier cycle sans attendre.
      void lireEtatSynchro().then((e) => {
        const actif = e.actif && e.raccordement === 'fait';
        const bascule = actif && etaitActif === false;
        etaitActif = actif;
        if (bascule) cycle();
      });
    }
  };
  Dexie.on('storagemutated', surMutation);
  void lireEtatSynchro().then((e) => {
    etaitActif ??= e.actif && e.raccordement === 'fait';
  });

  cycle(); // démarrage

  return () => {
    arrete = true;
    rattrapage = null;
    clearInterval(intervalle);
    clearTimeout(antiRebond);
    document.removeEventListener('visibilitychange', auVisible);
    window.removeEventListener('focus', cycle);
    window.removeEventListener('online', cycle);
    Dexie.on('storagemutated').unsubscribe(surMutation);
  };
}
