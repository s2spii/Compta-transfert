/**
 * Dialogue modal basé sur `<dialog>` : piège de focus natif, Échap pour fermer, focus restauré
 * sur l'élément déclencheur à la fermeture. Repli (attribut `open`) si `showModal` est absent.
 */
import { clsx } from 'clsx';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { messageErreur } from '@/donnees/erreurs';
import { useActionUnique } from './actionUnique';
import { Bouton } from './Bouton';
import { ZoneTexte } from './Champ';
import { IconeFermer } from './icones';
import { depilerDialogue, empilerDialogue } from './pileDialogues';
import { typo } from './typographie';

export interface ProprietesDialogue {
  ouvert: boolean;
  onFermer: () => void;
  titre: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Boutons du pied de dialogue. */
  actions?: ReactNode;
  /** `feuille` : panneau ancré en bas de l'écran sur mobile. */
  variante?: 'centre' | 'feuille';
  taille?: 'normal' | 'large';
  /** Ferme le dialogue au clic sur le fond (défaut : vrai). */
  fermerAuClicExterieur?: boolean;
  /** Affiche le bouton « Fermer » de l'en-tête (défaut : vrai) ; faux quand la fermeture passe par une action du pied. */
  boutonFermer?: boolean;
}

export function Dialogue({
  ouvert,
  onFermer,
  titre,
  description,
  children,
  actions,
  variante = 'centre',
  taille = 'normal',
  fermerAuClicExterieur = true,
  boutonFermer = true,
}: ProprietesDialogue) {
  const ref = useRef<HTMLDialogElement>(null);
  const declencheur = useRef<HTMLElement | null>(null);
  const fermerRef = useRef(onFermer);
  const id = useId();

  useEffect(() => {
    fermerRef.current = onFermer;
  });

  useEffect(() => {
    const dialogue = ref.current;
    if (!dialogue) return;
    if (ouvert) {
      declencheur.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (typeof dialogue.showModal === 'function') {
        if (!dialogue.open) dialogue.showModal();
      } else {
        dialogue.setAttribute('open', '');
      }
      empilerDialogue(dialogue);
      const cible =
        dialogue.querySelector<HTMLElement>('[data-autofocus]') ??
        dialogue.querySelector<HTMLElement>('input:not([type=hidden]), select, textarea') ??
        dialogue.querySelector<HTMLElement>('[data-action-principale]');
      cible?.focus();
      return;
    }
    if (dialogue.open || dialogue.hasAttribute('open')) {
      if (typeof dialogue.close === 'function') dialogue.close();
      else dialogue.removeAttribute('open');
      depilerDialogue(dialogue);
      declencheur.current?.focus();
    }
  }, [ouvert]);

  // Démontage pendant l'ouverture (navigation) : le dialogue quitte la pile.
  useEffect(() => {
    const dialogue = ref.current;
    return () => {
      if (dialogue) depilerDialogue(dialogue);
    };
  }, []);

  useEffect(() => {
    const dialogue = ref.current;
    if (!dialogue) return;
    const surAnnulation = (e: Event) => {
      e.preventDefault();
      fermerRef.current();
    };
    const surClic = (e: MouseEvent) => {
      if (fermerAuClicExterieur && e.target === dialogue) fermerRef.current();
    };
    const surTouche = (e: KeyboardEvent) => {
      // Repli quand `showModal` n'existe pas (Échap n'émet alors pas d'événement « cancel »).
      if (e.key === 'Escape' && typeof dialogue.showModal !== 'function') fermerRef.current();
    };
    dialogue.addEventListener('cancel', surAnnulation);
    dialogue.addEventListener('click', surClic);
    dialogue.addEventListener('keydown', surTouche);
    return () => {
      dialogue.removeEventListener('cancel', surAnnulation);
      dialogue.removeEventListener('click', surClic);
      dialogue.removeEventListener('keydown', surTouche);
    };
  }, [fermerAuClicExterieur]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-titre`}
      {...(description ? { 'aria-describedby': `${id}-description` } : {})}
      className={clsx(
        'border border-trait bg-surface p-0 text-encre shadow-flottante',
        variante === 'feuille'
          ? 'mx-auto mb-0 mt-auto w-full max-w-lg rounded-t-carte sm:mb-auto sm:rounded-carte'
          : 'm-auto w-[min(100%-2rem,32rem)] rounded-carte',
        taille === 'large' && 'sm:max-w-2xl sm:w-[min(100%-2rem,42rem)]',
      )}
    >
      {ouvert ? (
        <div className="flex max-h-[85dvh] flex-col">
          {/* Annonces des notifications émises pendant l'ouverture : hors du dialogue, la page est
              inerte pour les lecteurs d'écran (voir `Toasts.tsx`). */}
          <div className="sr-only" aria-live="polite" data-annonces="polite" />
          <div className="sr-only" aria-live="assertive" data-annonces="assertive" />
          <header className="flex items-start justify-between gap-3 border-b border-trait px-5 py-4">
            <div className="flex flex-col gap-1">
              <h2 id={`${id}-titre`} className="text-xl font-bold leading-tight">
                {titre}
              </h2>
              {description ? (
                <p id={`${id}-description`} className="text-encre-douce">
                  {typo(description)}
                </p>
              ) : null}
            </div>
            {boutonFermer ? (
              <Bouton variante="discret" aria-label="Fermer" onClick={onFermer} className="-mr-2 -mt-1 shrink-0" icone={<IconeFermer />} />
            ) : null}
          </header>
          {children ? <div className="overflow-y-auto overscroll-contain px-5 py-4">{children}</div> : null}
          {actions ? <footer className="flex flex-wrap justify-end gap-2 border-t border-trait px-5 py-3 zone-securisee-bas">{actions}</footer> : null}
        </div>
      ) : null}
    </dialog>
  );
}

export interface JustificationRequise {
  libelle: string;
  /** Nombre minimal de caractères (après suppression des espaces aux extrémités). */
  minimum: number;
  aide?: string;
}

export interface ProprietesConfirmerDialogue {
  ouvert: boolean;
  onFermer: () => void;
  titre: ReactNode;
  message: ReactNode;
  libelleConfirmer?: string;
  libelleAnnuler?: string;
  variante?: 'danger' | 'principal';
  /** Si fourni, un champ de justification obligatoire est affiché (motif, réouverture…). */
  justification?: JustificationRequise;
  /** Action confirmée ; une erreur levée est affichée dans le dialogue (qui reste ouvert). */
  onConfirmer: (justification: string) => void | Promise<void>;
}

/**
 * Confirmation avant toute action destructive (D-13 / PLAN). Gère le chargement et les erreurs ;
 * se ferme d'elle-même en cas de succès. Un double clic sur « Confirmer » n'exécute l'action
 * qu'une fois (verrou synchrone, revue K).
 */
export function ConfirmerDialogue({
  ouvert,
  onFermer,
  titre,
  message,
  libelleConfirmer = 'Confirmer',
  libelleAnnuler = 'Annuler',
  variante = 'danger',
  justification,
  onConfirmer,
}: ProprietesConfirmerDialogue) {
  const [texte, setTexte] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [etaitOuvert, setEtaitOuvert] = useState(ouvert);
  const action = useActionUnique();
  const chargement = action.enCours;

  // Réinitialise le formulaire à chaque ouverture.
  if (ouvert !== etaitOuvert) {
    setEtaitOuvert(ouvert);
    if (ouvert) {
      setTexte('');
      setErreur(null);
    }
  }

  const confirmer = () =>
    action.executer(async () => {
      const valeur = texte.trim();
      if (justification && valeur.length < justification.minimum) {
        setErreur(`Saisissez au moins ${justification.minimum} caractères.`);
        return;
      }
      setErreur(null);
      try {
        await onConfirmer(valeur);
        onFermer();
      } catch (e) {
        setErreur(messageErreur(e));
      }
    });

  return (
    <Dialogue
      ouvert={ouvert}
      onFermer={onFermer}
      titre={titre}
      fermerAuClicExterieur={!chargement}
      actions={
        <>
          <Bouton onClick={onFermer} disabled={chargement}>
            {libelleAnnuler}
          </Bouton>
          <Bouton variante={variante} onClick={() => void confirmer()} chargement={chargement} data-action-principale>
            {libelleConfirmer}
          </Bouton>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div>{typo(message)}</div>
        {justification ? (
          <ZoneTexte
            libelle={justification.libelle}
            aide={justification.aide ?? `${justification.minimum} caractères minimum.`}
            obligatoire
            value={texte}
            onChange={(e) => setTexte(e.target.value)}
            erreur={erreur ?? undefined}
          />
        ) : erreur ? (
          <p role="alert" className="font-semibold text-critique">
            {erreur}
          </p>
        ) : null}
      </div>
    </Dialogue>
  );
}
