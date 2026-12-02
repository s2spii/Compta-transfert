/**
 * Point d'entrée : styles, routeur, notifications, verrouillage, service worker.
 */
import './index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { InvitationMiseAJour } from './pwa/InvitationMiseAJour';
import { routes } from './routes';
import { GardeVerrouillage } from './securite/GardeVerrouillage';
import { FournisseurToasts } from './ui/Toasts';

// Chemin de base (D-20) : « / » en local, « /<nom-du-dépôt>/ » sur GitHub Pages.
const routeur = createBrowserRouter(routes, { basename: import.meta.env.BASE_URL.replace(/\/+$/, '') || '/' });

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
