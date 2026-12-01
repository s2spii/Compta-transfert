/** Aides de test : routeur de données en mémoire + toasts. Réservé aux tests de ce dossier. */
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { FournisseurToasts } from '@/ui/Toasts';

export function rendreAvecRoutes(routes: RouteObject[], entree: string) {
  const routeur = createMemoryRouter(routes, { initialEntries: [entree] });
  render(
    <FournisseurToasts>
      <RouterProvider router={routeur} />
    </FournisseurToasts>,
  );
  return routeur;
}
