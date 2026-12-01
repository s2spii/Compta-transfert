/**
 * Hooks d'interface : brouillons de formulaire, avertissement avant de quitter, état réseau.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react';
import { useBlocker } from 'react-router';
import { aujourdhui, type Jour } from '@/domaine/dates';

// ─── Brouillon de formulaire (D-11) ─────────────────────────────────────────

const PREFIXE_BROUILLON = 'compta-transfert:brouillon:';
const VERSION_BROUILLON = 1;

interface BrouillonStocke<T> {
  v: number;
  enregistreLe: string;
  valeur: T;
}

function lireBrouillon<T>(cle: string): BrouillonStocke<T> | null {
  try {
    const brut = localStorage.getItem(PREFIXE_BROUILLON + cle);
    if (!brut) return null;
    const stocke = JSON.parse(brut) as BrouillonStocke<T>;
    return stocke.v === VERSION_BROUILLON ? stocke : null;
  } catch {
    return null;
  }
}

function egal(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface Brouillon<T> {
  valeur: T;
  setValeur: Dispatch<SetStateAction<T>>;
  /** Vrai si la valeur initiale provient d'un brouillon restauré. */
  restaure: boolean;
  /** Date d'enregistrement du brouillon restauré (ISO). */
  restaureLe: string | null;
  /** Vrai si la valeur diffère de la valeur initiale. */
  modifie: boolean;
  /** Supprime le brouillon et revient à la valeur initiale (après enregistrement ou abandon). */
  effacer: () => void;
}

/**
 * État de formulaire sauvegardé automatiquement dans `localStorage` (délai `delaiMs`) et restauré
 * à la réouverture. Les valeurs doivent être sérialisables en JSON.
 */
export function useBrouillonFormulaire<T>(cle: string, valeurInitiale: T, options: { delaiMs?: number } = {}): Brouillon<T> {
  const delai = options.delaiMs ?? 400;
  const [initial] = useState(valeurInitiale);
  const [restauration] = useState(() => lireBrouillon<T>(cle));
  const [valeur, setValeur] = useState<T>(() => restauration?.valeur ?? initial);
  const ignorerProchaineSauvegarde = useRef(false);

  useEffect(() => {
    if (ignorerProchaineSauvegarde.current) {
      ignorerProchaineSauvegarde.current = false;
      return;
    }
    const minuterie = setTimeout(() => {
      try {
        if (egal(valeur, initial)) localStorage.removeItem(PREFIXE_BROUILLON + cle);
        else {
          const stocke: BrouillonStocke<T> = { v: VERSION_BROUILLON, enregistreLe: new Date().toISOString(), valeur };
          localStorage.setItem(PREFIXE_BROUILLON + cle, JSON.stringify(stocke));
        }
      } catch {
        // Stockage indisponible (navigation privée, quota) : le brouillon n'est simplement pas conservé.
      }
    }, delai);
    return () => clearTimeout(minuterie);
  }, [cle, valeur, initial, delai]);

  const effacer = useCallback(() => {
    ignorerProchaineSauvegarde.current = true;
    try {
      localStorage.removeItem(PREFIXE_BROUILLON + cle);
    } catch {
      // ignoré
    }
    setValeur(initial);
  }, [cle, initial]);

  return {
    valeur,
    setValeur,
    restaure: restauration !== null,
    restaureLe: restauration?.enregistreLe ?? null,
    modifie: !egal(valeur, initial),
    effacer,
  };
}

/**
 * Supprime les brouillons dont la clé commence par `prefixe`, sauf `cleConservee` (revue #7 :
 * brouillons d'édition d'une version périmée, qui ne doivent jamais être réappliqués).
 */
export function purgerBrouillons(prefixe: string, cleConservee: string): void {
  try {
    const aSupprimer: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const cle = localStorage.key(i);
      if (cle?.startsWith(PREFIXE_BROUILLON + prefixe) && cle !== PREFIXE_BROUILLON + cleConservee) aSupprimer.push(cle);
    }
    for (const cle of aSupprimer) localStorage.removeItem(cle);
  } catch {
    // Stockage indisponible : rien à purger.
  }
}

// ─── Avertissement avant de quitter (D-11) ──────────────────────────────────

export interface AvertissementQuitter {
  /** Vrai quand une navigation interne est suspendue en attente de confirmation. */
  navigationBloquee: boolean;
  /** Poursuit la navigation suspendue (modifications abandonnées). */
  confirmerNavigation: () => void;
  /** Annule la navigation suspendue (on reste sur la page). */
  annulerNavigation: () => void;
}

/**
 * Tant que `modifie` est vrai : avertissement du navigateur à la fermeture/rechargement de l'onglet
 * (`beforeunload`) et blocage des navigations internes (react-router `useBlocker`).
 * Afficher un dialogue quand `navigationBloquee` est vrai (voir `<DialogueQuitter>`).
 */
export function useAvertissementQuitter(modifie: boolean): AvertissementQuitter {
  useEffect(() => {
    if (!modifie) return;
    const avertir = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', avertir);
    return () => window.removeEventListener('beforeunload', avertir);
  }, [modifie]);

  const bloqueur = useBlocker(({ currentLocation, nextLocation }) => modifie && currentLocation.pathname !== nextLocation.pathname);
  return {
    navigationBloquee: bloqueur.state === 'blocked',
    confirmerNavigation: () => bloqueur.proceed?.(),
    annulerNavigation: () => bloqueur.reset?.(),
  };
}

// ─── État réseau ────────────────────────────────────────────────────────────

function abonnerReseau(rappel: () => void): () => void {
  window.addEventListener('online', rappel);
  window.addEventListener('offline', rappel);
  return () => {
    window.removeEventListener('online', rappel);
    window.removeEventListener('offline', rappel);
  };
}

/** Vrai si le navigateur signale une connexion réseau. */
export function useEnLigne(): boolean {
  return useSyncExternalStore(
    abonnerReseau,
    () => navigator.onLine,
    () => true,
  );
}

// ─── Jour courant (se met à jour à minuit) ──────────────────────────────────

function abonnerJour(rappel: () => void): () => void {
  // Vérification chaque minute, et au retour sur l'onglet (appareil sorti de veille).
  const minuterie = setInterval(rappel, 60_000);
  document.addEventListener('visibilitychange', rappel);
  return () => {
    clearInterval(minuterie);
    document.removeEventListener('visibilitychange', rappel);
  };
}

/**
 * Jour local courant (`YYYY-MM-DD`), réactif : passe au jour suivant après minuit sans
 * rechargement (l'application reste souvent ouverte toute la journée sur la caisse).
 */
export function useJourCourant(): Jour {
  return useSyncExternalStore(abonnerJour, () => aujourdhui(), () => aujourdhui());
}
