/**
 * Garde de verrouillage par code PIN (D-12), monté par `main.tsx` autour du routeur.
 * Aucun hook react-router ici (il est AU-DESSUS du routeur).
 *
 * - Verrouille au démarrage si un PIN est défini (rien de l'application n'est monté avant le
 *   premier déverrouillage).
 * - Verrouille après `delaiInactiviteMinutes` sans interaction, et au retour sur l'onglet si ce
 *   délai est dépassé.
 * - Pendant un verrouillage ultérieur, l'application reste montée mais masquée et inerte : une
 *   saisie en cours n'est pas perdue.
 * - Expose `useVerrouillage()` (« Verrouiller maintenant ») à toute l'application.
 *
 * Le PIN protège l'accès au poste ; il ne chiffre pas les données (voir docs/SECURITE.md).
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { lireParametres } from '@/donnees/parametres';
import { ContexteVerrouillage, type ApiVerrouillage } from './contexte';
import { EcranVerrouillage } from './EcranVerrouillage';
import { useInactivite } from './useInactivite';
import { verrouillageDisponible } from './verrouillage';

type Etat = 'chargement' | 'verrouille' | 'ouvert';

export function GardeVerrouillage({ children }: { children: ReactNode }) {
  // `null` : base illisible → pas de verrouillage possible (il n'y a alors rien à protéger).
  const parametres = useLiveQuery(
    () =>
      lireParametres().catch((erreur: unknown) => {
        console.error('Paramètres de verrouillage illisibles', erreur);
        return null;
      }),
    [],
  );
  const disponible = parametres ? verrouillageDisponible(parametres) : false;
  const [etat, setEtat] = useState<Etat>('chargement');
  const [applicationMontee, setApplicationMontee] = useState(false);
  const focusAvantVerrouillage = useRef<HTMLElement | null>(null);

  // État initial dérivé du premier chargement des paramètres.
  if (etat === 'chargement' && parametres !== undefined) setEtat(disponible ? 'verrouille' : 'ouvert');
  const verrouille = etat === 'verrouille' && disponible;
  if (etat !== 'chargement' && !verrouille && !applicationMontee) setApplicationMontee(true);

  const verrouiller = useCallback(() => {
    focusAvantVerrouillage.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEtat('verrouille');
  }, []);

  const delaiMs = (parametres?.verrouillage.delaiInactiviteMinutes ?? 10) * 60_000;
  useInactivite(disponible && etat === 'ouvert', delaiMs, verrouiller);

  // Rend le focus là où il était avant le verrouillage.
  useEffect(() => {
    if (verrouille) return;
    const element = focusAvantVerrouillage.current;
    focusAvantVerrouillage.current = null;
    if (element?.isConnected) element.focus();
  }, [verrouille]);

  const api = useMemo<ApiVerrouillage>(() => ({ disponible, verrouille, verrouiller }), [disponible, verrouille, verrouiller]);

  if (etat === 'chargement') return <div className="min-h-dvh bg-papier" aria-busy="true" />;
  return (
    <ContexteVerrouillage.Provider value={api}>
      {applicationMontee ? (
        <div hidden={verrouille} inert={verrouille}>
          {children}
        </div>
      ) : null}
      {verrouille ? (
        <EcranVerrouillage
          poste={parametres?.nomPoste ?? ''}
          bloqueJusquA={parametres?.verrouillage.bloqueJusquA ?? null}
          onDeverrouille={() => setEtat('ouvert')}
        />
      ) : null}
    </ContexteVerrouillage.Provider>
  );
}
