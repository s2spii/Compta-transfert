/**
 * Détection d'inactivité : appelle `onExpire` quand aucune interaction (clavier, pointeur,
 * défilement, toucher) n'a eu lieu pendant `delaiMs`. Vérifie aussi au retour sur l'onglet
 * (les minuteries sont ralenties en arrière-plan : le temps passé ailleurs compte).
 */
import { useEffect, useRef } from 'react';

const EVENEMENTS_ACTIVITE = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;
const INTERVALLE_VERIFICATION_MS = 15_000;

export function useInactivite(actif: boolean, delaiMs: number, onExpire: () => void): void {
  const rappel = useRef(onExpire);
  useEffect(() => {
    rappel.current = onExpire;
  });

  useEffect(() => {
    if (!actif) return;
    let derniereActivite = Date.now();
    const surActivite = () => {
      derniereActivite = Date.now();
    };
    const verifier = () => {
      if (Date.now() - derniereActivite >= delaiMs) rappel.current();
    };
    const surVisibilite = () => {
      if (document.visibilityState !== 'hidden') verifier();
    };
    const options: AddEventListenerOptions = { passive: true, capture: true };
    for (const nom of EVENEMENTS_ACTIVITE) window.addEventListener(nom, surActivite, options);
    document.addEventListener('visibilitychange', surVisibilite);
    window.addEventListener('focus', verifier);
    const minuterie = window.setInterval(verifier, Math.min(INTERVALLE_VERIFICATION_MS, delaiMs));
    return () => {
      for (const nom of EVENEMENTS_ACTIVITE) window.removeEventListener(nom, surActivite, options);
      document.removeEventListener('visibilitychange', surVisibilite);
      window.removeEventListener('focus', verifier);
      window.clearInterval(minuterie);
    };
  }, [actif, delaiMs]);
}
