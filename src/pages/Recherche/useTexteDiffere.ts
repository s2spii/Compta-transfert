/**
 * Saisie de texte différée : l'affichage suit la frappe immédiatement, mais la valeur « officielle »
 * (URL, requête) n'est mise à jour qu'après une courte pause. Se resynchronise si la valeur de
 * l'URL change de l'extérieur (retour arrière, lien partagé).
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export function useTexteDiffere(valeurUrl: string, surChangement: (valeur: string) => void, delaiMs = 300): [string, (valeur: string) => void] {
  const [texte, setTexte] = useState(valeurUrl);
  const [urlConnue, setUrlConnue] = useState(valeurUrl);
  const [enAttente, setEnAttente] = useState(false);
  const minuterie = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const rappel = useRef(surChangement);

  useEffect(() => {
    rappel.current = surChangement;
  });
  useEffect(() => () => clearTimeout(minuterie.current), []);

  if (valeurUrl !== urlConnue) {
    setUrlConnue(valeurUrl);
    if (!enAttente && valeurUrl !== texte) setTexte(valeurUrl);
  }

  const modifier = useCallback(
    (valeur: string) => {
      setTexte(valeur);
      clearTimeout(minuterie.current);
      setEnAttente(true);
      minuterie.current = setTimeout(() => {
        rappel.current(valeur);
        setEnAttente(false);
      }, delaiMs);
    },
    [delaiMs],
  );
  return [texte, modifier];
}
