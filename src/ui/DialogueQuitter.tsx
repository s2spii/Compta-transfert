/**
 * Garde de formulaire : à placer dans toute page de saisie.
 * `<DialogueQuitter modifie={brouillon.modifie} />` (nécessite le routeur de données).
 */
import { Bouton } from './Bouton';
import { Dialogue } from './Dialogue';
import { useAvertissementQuitter } from './hooks';

export function DialogueQuitter({ modifie, message }: { modifie: boolean; message?: string }) {
  const { navigationBloquee, confirmerNavigation, annulerNavigation } = useAvertissementQuitter(modifie);
  return (
    <Dialogue
      ouvert={navigationBloquee}
      onFermer={annulerNavigation}
      titre="Quitter sans enregistrer ?"
      actions={
        <>
          <Bouton onClick={annulerNavigation} data-action-principale>
            Rester sur la page
          </Bouton>
          <Bouton variante="danger" onClick={confirmerNavigation}>
            Quitter la page
          </Bouton>
        </>
      }
    >
      <p>{message ?? 'Votre saisie n’est pas enregistrée. Elle reste disponible en brouillon sur cet appareil.'}</p>
    </Dialogue>
  );
}
