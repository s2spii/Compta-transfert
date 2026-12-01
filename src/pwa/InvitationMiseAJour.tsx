/**
 * Enregistrement du service worker et invite « Nouvelle version disponible » (D-11).
 * Version minimale du lot 1 ; l'agent « pwa-securite-sauvegarde » la complétera.
 * Jamais de rechargement forcé : l'utilisateur choisit le moment (pas pendant une saisie).
 */
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Bouton } from '@/ui/Bouton';

export function InvitationMiseAJour() {
  const {
    needRefresh: [miseAJourDisponible, setMiseAJourDisponible],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisterError: (erreur: unknown) => console.error('Service worker non enregistré', erreur),
  });

  if (!miseAJourDisponible) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-24 z-50 mx-auto flex max-w-md flex-wrap items-center gap-3 rounded-carte border border-bic bg-surface p-4 shadow-flottante pc:bottom-6"
    >
      <p className="flex-1 font-semibold">Une nouvelle version de l’application est disponible.</p>
      <div className="flex gap-2">
        <Bouton variante="discret" onClick={() => setMiseAJourDisponible(false)}>
          Plus tard
        </Bouton>
        <Bouton variante="principal" onClick={() => void updateServiceWorker(true)}>
          Mettre à jour
        </Bouton>
      </div>
    </div>
  );
}
