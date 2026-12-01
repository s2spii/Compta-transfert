/**
 * Notifications éphémères (« toasts ») annoncées aux lecteurs d'écran (`aria-live`).
 *
 * ```tsx
 * const toast = useToast();
 * toast.succes('Opération enregistrée');
 * toast.erreur(messageErreur(e));
 * ```
 */
import { clsx } from 'clsx';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { IconeAlerte, IconeFermer, IconeInfo, IconeValide } from './icones';

export type TypeToast = 'succes' | 'erreur' | 'info';

export interface ActionToast {
  libelle: string;
  onClick: () => void;
}

export interface Toast {
  id: number;
  type: TypeToast;
  message: string;
  action?: ActionToast | undefined;
}

export interface OptionsToast {
  /** Bouton d'action (ex. « Annuler », « Voir »). */
  action?: ActionToast;
  /** Durée d'affichage en ms (défaut : 5 s, 9 s pour les erreurs ; 0 = jusqu'à fermeture). */
  duree?: number;
}

export interface ApiToasts {
  succes: (message: string, options?: OptionsToast) => number;
  erreur: (message: string, options?: OptionsToast) => number;
  info: (message: string, options?: OptionsToast) => number;
  fermer: (id: number) => void;
}

const ContexteToasts = createContext<ApiToasts | null>(null);

const STYLES: Record<TypeToast, string> = {
  succes: 'border-succes',
  erreur: 'border-critique',
  info: 'border-bic',
};

const ICONES: Record<TypeToast, ReactNode> = {
  succes: <IconeValide className="text-succes" />,
  erreur: <IconeAlerte className="text-critique" />,
  info: <IconeInfo className="text-bic" />,
};

export function FournisseurToasts({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const compteur = useRef(0);

  const fermer = useCallback((id: number) => {
    setToasts((liste) => liste.filter((t) => t.id !== id));
  }, []);

  const ajouter = useCallback(
    (type: TypeToast, message: string, options: OptionsToast = {}) => {
      compteur.current += 1;
      const id = compteur.current;
      setToasts((liste) => [...liste.slice(-3), { id, type, message, action: options.action }]);
      const duree = options.duree ?? (type === 'erreur' ? 9000 : 5000);
      if (duree > 0) setTimeout(() => fermer(id), duree);
      return id;
    },
    [fermer],
  );

  const api = useMemo<ApiToasts>(
    () => ({
      succes: (m, o) => ajouter('succes', m, o),
      erreur: (m, o) => ajouter('erreur', m, o),
      info: (m, o) => ajouter('info', m, o),
      fermer,
    }),
    [ajouter, fermer],
  );

  return (
    <ContexteToasts.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        aria-relevant="additions"
        className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex flex-col items-center gap-2 px-4 pc:bottom-6 pc:items-end pc:pr-6"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.type === 'erreur' ? 'alert' : 'status'}
            className={clsx(
              'pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-bouton border-l-4 bg-surface px-4 py-3 text-encre shadow-flottante',
              STYLES[t.type],
            )}
          >
            <span className="mt-0.5 shrink-0">{ICONES[t.type]}</span>
            <p className="flex-1 font-medium">{t.message}</p>
            {t.action ? (
              <button
                type="button"
                className="min-h-11 shrink-0 rounded-bouton px-2 font-semibold text-bic hover:bg-bic-clair"
                onClick={() => {
                  t.action?.onClick();
                  fermer(t.id);
                }}
              >
                {t.action.libelle}
              </button>
            ) : null}
            <button
              type="button"
              aria-label="Fermer la notification"
              className="-my-1 -mr-2 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-bouton text-encre-douce hover:bg-surface-2"
              onClick={() => fermer(t.id)}
            >
              <IconeFermer taille={18} />
            </button>
          </div>
        ))}
      </div>
    </ContexteToasts.Provider>
  );
}

/** Accès aux notifications. Doit être utilisé sous `<FournisseurToasts>` (monté dans `main.tsx`). */
export function useToast(): ApiToasts {
  const api = useContext(ContexteToasts);
  if (!api) throw new Error('useToast doit être utilisé à l’intérieur de <FournisseurToasts>.');
  return api;
}
