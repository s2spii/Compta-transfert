/**
 * Service worker (D-11) : enregistrement, invite « Nouvelle version disponible », annonce
 * « Prête à fonctionner hors ligne » au premier cache, recherche périodique de mise à jour.
 *
 * Jamais de rechargement forcé : l'utilisateur choisit le moment (pas pendant une saisie ;
 * les brouillons de formulaires sont de toute façon conservés). Monté par `main.tsx`, ce
 * composant lance aussi les tâches de démarrage (`demarrage.ts`).
 */
import { useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Bouton } from '@/ui/Bouton';
import { IconeInfo } from '@/ui/icones';
import { useToast } from '@/ui/Toasts';
import { lancerTachesDemarrage } from './demarrage';

/** Intervalle de recherche d'une nouvelle version quand l'application reste ouverte. */
const INTERVALLE_VERIFICATION_MS = 60 * 60 * 1000;

export function InvitationMiseAJour() {
  const toast = useToast();
  const [miseAJourEnCours, setMiseAJourEnCours] = useState(false);
  const {
    needRefresh: [miseAJourDisponible, setMiseAJourDisponible],
    updateServiceWorker,
  } = useRegisterSW({
    onOfflineReady() {
      toast.succes('Application prête à fonctionner hors ligne.', { duree: 8000 });
    },
    onRegisteredSW(_url: string, enregistrement: ServiceWorkerRegistration | undefined) {
      if (!enregistrement) return;
      setInterval(() => {
        if (navigator.onLine && !enregistrement.installing) void enregistrement.update().catch(() => undefined);
      }, INTERVALLE_VERIFICATION_MS);
    },
    onRegisterError(erreur: unknown) {
      console.error('Service worker non enregistré', erreur);
    },
  });

  useEffect(() => {
    lancerTachesDemarrage();
  }, []);

  if (!miseAJourDisponible) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-3 top-16 z-50 mx-auto flex max-w-md flex-wrap items-center gap-x-3 gap-y-2 rounded-carte border border-bic bg-surface p-4 shadow-flottante pc:left-auto pc:right-6 pc:top-[4.5rem] pc:mx-0 pc:max-w-none pc:flex-nowrap pc:py-3"
    >
      <IconeInfo className="shrink-0 text-bic" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Nouvelle version disponible</p>
        <p className="text-sm text-encre-douce">Vos données et vos saisies en cours sont conservées.</p>
      </div>
      <div className="flex w-full justify-end gap-2 pc:w-auto">
        <Bouton variante="discret" onClick={() => setMiseAJourDisponible(false)} disabled={miseAJourEnCours}>
          Plus tard
        </Bouton>
        <Bouton
          variante="principal"
          chargement={miseAJourEnCours}
          onClick={() => {
            setMiseAJourEnCours(true);
            void updateServiceWorker(true);
          }}
        >
          Mettre à jour
        </Bouton>
      </div>
    </div>
  );
}
