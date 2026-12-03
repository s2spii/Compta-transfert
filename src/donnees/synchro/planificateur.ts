/**
 * Planificateur de la synchronisation automatique (déclencheurs, anti-rebond, un seul cycle à la
 * fois) et état d'exécution observable. Aucune dépendance à l'interface (`@/ui`, `@/pages`).
 */
import Dexie from 'dexie';
import { db } from '../db';
import { lireEtatSynchro } from './etat';
import { synchroniser, type ResultatSynchro } from './moteur';

export const DELAI_ANTI_REBOND_MS = 3_000;
export const INTERVALLE_SYNCHRO_MS = 5 * 60_000;
const NOM_VERROU = 'compta-transfert-synchro';

export interface ExecutionSynchro {
  enCours: boolean;
  erreur: string | null;
  recus: number;
  envoyes: number;
}

let execution: ExecutionSynchro = { enCours: false, erreur: null, recus: 0, envoyes: 0 };
const abonnes = new Set<(e: ExecutionSynchro) => void>();
let drapeauEnCours = false;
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

async function dansVerrou<T>(travail: () => Promise<T>): Promise<T | null> {
  const verrous = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!verrous) return travail();
  let resultat: T | null = null;
  await verrous.request(NOM_VERROU, { ifAvailable: true }, async (verrou) => {
    if (verrou) resultat = await travail();
  });
  return resultat;
}

/**
 * Un cycle, si les conditions sont réunies ; `null` sinon. Ne lève jamais : l'erreur est
 * enregistrée dans l'état observable.
 */
async function lancerCycle(automatique: boolean, fonction: () => Promise<unknown>): Promise<unknown> {
  if (drapeauEnCours) {
    if (automatique) rattrapage = fonction;
    return null;
  }
  if (horsLigne()) return null;
  drapeauEnCours = true;
  try {
    const etat = await lireEtatSynchro();
    if (!etat.actif || etat.raccordement !== 'fait') return null;
    // Session expirée : on ne harcèle pas le serveur ; seule la demande manuelle réessaie.
    if (automatique && etat.derniereErreur === 'non_connecte') return null;
    const resultat = await dansVerrou(async () => {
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
    });
    return resultat;
  } catch (erreur) {
    publier({ erreur: erreur instanceof Error ? erreur.message : 'Échec de la synchronisation.' });
    return null;
  } finally {
    drapeauEnCours = false;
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
