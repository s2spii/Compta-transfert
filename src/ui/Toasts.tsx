/**
 * Notifications éphémères (« toasts ») annoncées aux lecteurs d'écran (`aria-live`).
 *
 * ```tsx
 * const toast = useToast();
 * toast.succes('Opération enregistrée');
 * toast.erreur(messageErreur(e));
 * ```
 *
 * Affichage au-dessus des dialogues modaux : le conteneur est un `popover="manual"` placé dans la
 * couche supérieure (top layer) dès le montage — il reste affiché, même vide, pour que sa région
 * `aria-live` soit stable. Un `<dialog>` ouvert ensuite passe au-dessus de lui ; si un toast
 * arrive pendant qu'un dialogue modal est ouvert, le conteneur est replacé au sommet de la
 * couche supérieure (au-dessus du fond assombri). Mais tout ce qui est hors du dialogue modal
 * est alors inerte (ni lu ni cliquable) : le message est donc AUSSI annoncé dans la région
 * `aria-live` interne du dialogue (`[data-annonces]`, voir `Dialogue.tsx`).
 */
import { clsx } from 'clsx';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { IconeAlerte, IconeFermer, IconeInfo, IconeValide } from './icones';
import { abonnerPileDialogues, dialogueModalSommet } from './pileDialogues';
import { typographie } from '@/domaine/texte';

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

/** Durée de présence d'une annonce dans la région interne d'un dialogue. */
const DUREE_ANNONCE_DIALOGUE_MS = 10_000;

/**
 * API Popover disponible ? Sinon (navigateur ancien, jsdom), l'attribut n'est pas posé : il
 * masquerait le conteneur sans moyen de l'afficher ; on garde alors un simple `fixed z-50`.
 */
const POPOVER_PRIS_EN_CHARGE = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function';

/** Place (ou replace) le conteneur au sommet de la couche supérieure. */
function placerAuSommet(element: HTMLElement): void {
  if (!POPOVER_PRIS_EN_CHARGE || !element.hasAttribute('popover')) return;
  if (element.matches(':popover-open')) element.hidePopover();
  element.showPopover();
}

/** Annonce un message dans la région `aria-live` interne du dialogue modal ouvert. */
function annoncerDansDialogue(dialogue: HTMLDialogElement, toast: Toast): void {
  const region = dialogue.querySelector<HTMLElement>(`[data-annonces="${toast.type === 'erreur' ? 'assertive' : 'polite'}"]`);
  if (!region) return;
  const annonce = document.createElement('p');
  annonce.textContent = typographie(toast.message);
  region.append(annonce);
  setTimeout(() => annonce.remove(), DUREE_ANNONCE_DIALOGUE_MS);
}

export function FournisseurToasts({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const compteur = useRef(0);
  const conteneur = useRef<HTMLDivElement>(null);
  const dernierAnnonce = useRef(0);
  const nombreVisibles = useRef(0);

  // Couche supérieure dès le montage : la région live existe avant tout message.
  useLayoutEffect(() => {
    if (conteneur.current) placerAuSommet(conteneur.current);
  }, []);

  // Effet passif, donc APRÈS ceux des dialogues (enfants) : si une confirmation ferme son
  // dialogue dans le même rendu que le toast, le dialogue est déjà fermé ici et le toast est
  // annoncé normalement par la région du conteneur.
  useEffect(() => {
    nombreVisibles.current = toasts.length;
    const nouveaux = toasts.filter((t) => t.id > dernierAnnonce.current);
    if (nouveaux.length === 0) return;
    dernierAnnonce.current = Math.max(...nouveaux.map((t) => t.id));
    const dialogue = dialogueModalSommet();
    if (!dialogue) return;
    if (conteneur.current) placerAuSommet(conteneur.current);
    for (const t of nouveaux) annoncerDansDialogue(dialogue, t);
  }, [toasts]);

  // Un dialogue modal qui s'ouvre pendant qu'un toast est affiché ne doit pas le recouvrir.
  useEffect(
    () =>
      abonnerPileDialogues(() => {
        if (nombreVisibles.current > 0 && dialogueModalSommet() && conteneur.current) placerAuSommet(conteneur.current);
      }),
    [],
  );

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
        ref={conteneur}
        popover={POPOVER_PRIS_EN_CHARGE ? 'manual' : undefined}
        aria-live="polite"
        aria-relevant="additions"
        className="pointer-events-none fixed inset-x-0 top-auto bottom-24 z-50 m-0 flex h-auto w-auto flex-col items-center gap-2 overflow-visible border-0 bg-transparent p-0 px-4 text-encre pc:bottom-6 pc:items-end pc:pr-6"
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
            <p className="flex-1 font-medium">{typographie(t.message)}</p>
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
