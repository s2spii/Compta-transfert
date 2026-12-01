import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { viderBase } from '@/donnees/db';
import { creerOperation } from '@/donnees/operations';
import PageOperations from './index';
import { rendreAvecRoutes } from './outilsTest';

const routes = [
  { path: '/operations', Component: PageOperations },
  { path: '/operations/:id', Component: () => <p>Détail</p> },
  { path: '/operations/nouvelle', Component: () => <p>Nouvelle</p> },
];

const base = { dateHeure: '2026-11-30T10:00:00.000Z', type: 'ENVOI' as const };

beforeEach(async () => {
  localStorage.clear();
  await viderBase();
  await creerOperation({ ...base, operateur: 'WU', montantCentimes: 10_000, mtcn: 'AAA111' });
  await creerOperation({ ...base, operateur: 'RIA', montantCentimes: 25_000, statut: 'brouillon' });
  await creerOperation({ ...base, operateur: 'MG', montantCentimes: 4_000, client: 'Awa Diallo' });
});

const lignes = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);

describe('Liste des opérations : filtres synchronisés avec l’URL', () => {
  it('applique les filtres présents dans l’URL (lien du tableau de bord)', async () => {
    rendreAvecRoutes(routes, '/operations?statut=brouillon');
    await waitFor(() => expect(lignes()).toHaveLength(1));
    expect(within(lignes()[0]!).getByText('RIA')).toBeInTheDocument();
    expect(screen.getByLabelText('Statut')).toHaveValue('brouillon');
  });

  it('écrit les changements de filtre dans l’URL', async () => {
    const utilisateur = userEvent.setup();
    const routeur = rendreAvecRoutes(routes, '/operations');
    await waitFor(() => expect(lignes()).toHaveLength(3));

    await utilisateur.click(screen.getByRole('checkbox', { name: 'Western Union' }));
    await waitFor(() => expect(routeur.state.location.search).toBe('?operateur=WU'));
    await waitFor(() => expect(lignes()).toHaveLength(1));

    await utilisateur.selectOptions(screen.getByLabelText('Statut'), 'validee');
    await waitFor(() => expect(routeur.state.location.search).toContain('statut=validee'));
  });

  it('reporte la recherche texte dans l’URL après un court délai', async () => {
    const utilisateur = userEvent.setup();
    const routeur = rendreAvecRoutes(routes, '/operations');
    await utilisateur.type(await screen.findByRole('searchbox', { name: 'Recherche' }), 'awa');
    await waitFor(() => expect(routeur.state.location.search).toBe('?q=awa'));
    await waitFor(() => expect(lignes()).toHaveLength(1));
    expect(within(lignes()[0]!).getByText('MoneyGram')).toBeInTheDocument();
  });

  it('réinitialise les filtres (et l’URL)', async () => {
    const utilisateur = userEvent.setup();
    const routeur = rendreAvecRoutes(routes, '/operations?operateur=RIA&q=zzz');
    await screen.findByText('Aucune opération ne correspond à ces filtres');
    await utilisateur.click(screen.getAllByRole('button', { name: /Réinitialiser/ })[0]!);
    await waitFor(() => expect(routeur.state.location.search).toBe(''));
    await waitFor(() => expect(lignes()).toHaveLength(3));
  });

  it('affiche les totaux de la sélection (validées seulement)', async () => {
    rendreAvecRoutes(routes, '/operations');
    const totaux = await screen.findByRole('heading', { name: 'Totaux de la sélection' });
    const zone = totaux.closest('section')!;
    await waitFor(() => expect(zone.textContent?.replace(/[\u00a0\u202f]/g, ' ')).toContain('140,00 €'));
  });
});
