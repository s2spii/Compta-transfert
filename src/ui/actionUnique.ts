/**
 * Revue K (défaut n° 2) : garde contre le double déclenchement d'une action qui écrit (double
 * clic, double Entrée, deux soumissions dans la même tâche, avant le rendu suivant).
 *
 * Le verrou est une `ref` posée SYNCHRONEMENT, avant tout `await` : un état React (`enCours`)
 * n'est relu qu'au rendu suivant et ne suffit pas, surtout quand l'action commence par une
 * lecture asynchrone (confirmation D-19, recherche de doublons). Le verrou est levé quand
 * l'action se termine : succès, erreur, ou renoncement (l'utilisateur annule une confirmation).
 */
import { useCallback, useRef, useState } from 'react';

export interface ActionUnique {
  /** Vrai pendant l'action : désactiver le bouton, afficher l'indicateur de chargement. */
  enCours: boolean;
  /** Clé passée à `executer` (bouton ou élément concerné), `null` hors action. */
  cle: string | null;
  /**
   * Exécute `action` si aucune action de ce hook n'est en cours ; sinon ne fait rien et renvoie
   * `undefined`. Les erreurs de l'action sont propagées (le verrou est levé avant).
   */
  executer: <T>(action: () => Promise<T>, cle?: string) => Promise<T | undefined>;
}

export function useActionUnique(): ActionUnique {
  const verrou = useRef(false);
  const [cle, setCle] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  const executer = useCallback(async <T>(action: () => Promise<T>, cleAction?: string): Promise<T | undefined> => {
    if (verrou.current) return undefined;
    verrou.current = true;
    setEnCours(true);
    setCle(cleAction ?? '');
    try {
      return await action();
    } finally {
      verrou.current = false;
      setEnCours(false);
      setCle(null);
    }
  }, []);

  return { enCours, cle, executer };
}
