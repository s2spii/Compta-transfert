/**
 * Point d'entrée : styles, routeur, notifications, verrouillage, service worker.
 */
import './index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { demarrerSynchroAutomatique } from './donnees/synchro/planificateur';
import { InvitationMiseAJour } from './pwa/InvitationMiseAJour';
import { routes } from './routes';
import { GardeVerrouillage } from './securite/GardeVerrouillage';
import { FournisseurToasts } from './ui/Toasts';

// Synchronisation facultative : sans compte actif, ne fait rien. Démarrée une fois, hors rendu React.
demarrerSynchroAutomatique();

const routeur = createBrowserRouter(routes);

const racine = document.getElementById('racine');
if (!racine) throw new Error('Élément #racine introuvable dans index.html');

createRoot(racine).render(
  <StrictMode>
    <FournisseurToasts>
      <GardeVerrouillage>
        <RouterProvider router={routeur} />
      </GardeVerrouillage>
      <InvitationMiseAJour />
    </FournisseurToasts>
  </StrictMode>,
);
