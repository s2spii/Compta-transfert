/** État de synchronisation observable par l'interface (aucune dépendance à `@/ui`). */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { db } from '../db';
import { lireEtatSynchro } from './etat';
import { abonnerExecution, type ExecutionSynchro } from './planificateur';

export type StatutSynchro = 'desactivee' | 'raccordement' | 'en_cours' | 'a_jour' | 'en_attente' | 'hors_ligne' | 'reconnexion' | 'erreur';

export interface VueSynchro {
  statut: StatutSynchro;
  enAttente: number;
  derniereSynchroLe: string | null;
  erreur: string | null;
  ignores: number;
  /** Éléments reçus pendant le cycle en cours (progression). */
  recus: number;
}

function abonnerReseau(rappel: () => void): () => void {
  window.addEventListener('online', rappel);
  window.addEventListener('offline', rappel);
  return () => {
    window.removeEventListener('online', rappel);
    window.removeEventListener('offline', rappel);
  };
}

function useConnecte(): boolean {
  return useSyncExternalStore(abonnerReseau, () => navigator.onLine, () => true);
}

export function useSynchro(): VueSynchro {
  const etat = useLiveQuery(() => lireEtatSynchro(), []);
  const enAttente = useLiveQuery(() => db.outbox.count(), []) ?? 0;
  const enLigne = useConnecte();
  const [execution, setExecution] = useState<ExecutionSynchro>({ enCours: false, erreur: null, recus: 0, envoyes: 0 });
  useEffect(() => abonnerExecution(setExecution), []);

  const derniereSynchroLe = etat?.derniereSynchroLe ?? null;
  const ignores = etat?.ignores ?? 0;
  const nonConnecte = etat?.derniereErreur === 'non_connecte';
  const erreur = execution.erreur ?? (nonConnecte ? null : (etat?.derniereErreur ?? null));

  let statut: StatutSynchro;
  if (!etat?.actif) statut = 'desactivee';
  else if (etat.raccordement !== 'fait') statut = 'raccordement';
  else if (execution.enCours) statut = 'en_cours';
  else if (nonConnecte) statut = 'reconnexion';
  else if (!enLigne) statut = 'hors_ligne';
  else if (erreur) statut = 'erreur';
  else if (enAttente > 0) statut = 'en_attente';
  else statut = 'a_jour';

  return { statut, enAttente, derniereSynchroLe, erreur, ignores, recus: execution.recus };
}
