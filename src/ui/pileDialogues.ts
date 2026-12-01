/**
 * Pile des dialogues modaux ouverts (`<dialog>` affichés par `showModal`).
 *
 * Quand un dialogue modal est ouvert, tout le reste du document est inerte : invisible pour les
 * lecteurs d'écran et non cliquable, y compris un élément de la couche supérieure (popover)
 * affiché après lui. Les notifications (`Toasts.tsx`) consultent donc cette pile pour s'annoncer
 * dans le dialogue au sommet et se replacer au-dessus de son fond.
 */

const pile: HTMLDialogElement[] = [];
const abonnes = new Set<() => void>();

function notifier(): void {
  for (const rappel of abonnes) rappel();
}

/** Déclare un dialogue modal ouvert (il passe au sommet de la pile). */
export function empilerDialogue(dialogue: HTMLDialogElement): void {
  const index = pile.indexOf(dialogue);
  if (index !== -1) pile.splice(index, 1);
  pile.push(dialogue);
  notifier();
}

/** Retire un dialogue de la pile (fermeture ou démontage). Sans effet s'il n'y est pas. */
export function depilerDialogue(dialogue: HTMLDialogElement): void {
  const index = pile.indexOf(dialogue);
  if (index === -1) return;
  pile.splice(index, 1);
  notifier();
}

/** Dialogue modal ouvert le plus récent, ou `null`. */
export function dialogueModalSommet(): HTMLDialogElement | null {
  return pile.at(-1) ?? null;
}

/** S'abonne aux changements de la pile. Renvoie la fonction de désabonnement. */
export function abonnerPileDialogues(rappel: () => void): () => void {
  abonnes.add(rappel);
  return () => {
    abonnes.delete(rappel);
  };
}
