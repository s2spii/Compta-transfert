import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { aujourdhui } from '@/domaine/dates';
import type { AuditEntree } from '@/domaine/types';
import { creerDepot, modifierDepot } from '@/donnees/depots';
import { viderBase } from '@/donnees/db';
import { FournisseurToasts } from '@/ui/Toasts';
import { calculerDiff, lignesModifiees } from './diff';
import { DetailEntreeAudit } from './DiffAudit';
import PageAudit from './index';
import { filtresDepuisUrl, filtresVersRequete, filtresVersUrl, lienEntite } from './outils';

const espaces = (s: string | null | undefined) => (s ?? '').replace(/[\u00a0\u202f]/g, ' ');

describe('calculerDiff', () => {
  it('présente les champs modifiés avec montants formatés et libellés français', () => {
    const avant = { montantCentimes: 5_000, devise: 'EUR', operateur: 'WU', statut: 'valide', reference: 'A1', version: 1 };
    const apres = { ...avant, montantCentimes: 8_000, statut: 'annule', version: 2 };
    const modifiees = lignesModifiees(calculerDiff(avant, apres));
    const montant = modifiees.find((l) => l.chemin === 'montantCentimes');
    expect(montant).toMatchObject({ libelle: 'Montant', type: 'modifie' });
    expect(espaces(montant?.avant)).toBe('50,00 €');
    expect(espaces(montant?.apres)).toBe('80,00 €');
    expect(modifiees.find((l) => l.chemin === 'statut')).toMatchObject({ avant: 'Validé', apres: 'Annulé' });
    expect(modifiees.find((l) => l.chemin === 'reference')).toBeUndefined();
  });

  it('formate les dates en français et résume la répartition', () => {
    const diff = calculerDiff(
      { dateHeure: '2026-11-30T16:00:00.000Z', devise: 'EUR', repartition: [{ operateur: 'WU', montantCentimes: 1_000 }] },
      { dateHeure: '2026-12-01T09:30:00.000Z', devise: 'EUR', repartition: [{ operateur: 'WU', montantCentimes: 600 }, { operateur: 'RIA', montantCentimes: 400 }] },
    );
    expect(diff.find((l) => l.chemin === 'dateHeure')?.apres).toMatch(/^01\/12\/2026 10:30$/);
    expect(espaces(diff.find((l) => l.chemin === 'repartition')?.apres)).toBe('Western Union 6,00 €, RIA 4,00 €');
  });

  it('traite la création (tout ajouté) et la purge (tout retiré)', () => {
    const creation = calculerDiff(undefined, { montantCentimes: 100, devise: 'EUR' });
    expect(creation.every((l) => l.type === 'ajoute')).toBe(true);
    const purge = calculerDiff({ commentaire: 'x' }, undefined);
    expect(purge).toEqual([{ chemin: 'commentaire', libelle: 'Commentaire', avant: 'x', type: 'supprime' }]);
  });
});

describe('outils d’URL', () => {
  it('lit et écrit les filtres, en ignorant les valeurs invalides', () => {
    const f = filtresDepuisUrl(new URLSearchParams('debut=2026-12-01&action=export&entite=nimporte&q=abc&poste=Caisse'));
    expect(f).toEqual({ debut: '2026-12-01', fin: '', action: 'export', entite: '', poste: 'Caisse', q: 'abc' });
    expect(filtresVersUrl(f).toString()).toBe('debut=2026-12-01&action=export&poste=Caisse&q=abc');
    // Le poste est un filtre de la requête, distinct de la recherche de texte.
    expect(filtresVersRequete(f)).toMatchObject({ texte: 'abc', poste: 'Caisse', actions: ['export'] });
    expect(filtresVersRequete({ ...f, q: '' })).toMatchObject({ texte: undefined, poste: 'Caisse' });
  });

  it('donne le lien de l’entité', () => {
    expect(lienEntite({ entite: 'depot', entiteId: 'd1' })).toBe('/depots/d1');
    expect(lienEntite({ entite: 'parametres', entiteId: undefined })).toBeNull();
  });
});

describe('DetailEntreeAudit', () => {
  const entree: AuditEntree = {
    id: 'a1',
    horodatage: '2026-12-01T10:00:00.000Z',
    poste: 'Caisse 1',
    action: 'modification',
    entite: 'depot',
    entiteId: 'd1',
    resume: 'Modification',
    avant: { montantCentimes: 5_000, devise: 'EUR', version: 1 },
    apres: { montantCentimes: 8_000, devise: 'EUR', version: 2 },
  };

  it('affiche avant / après et un lien quand l’élément existe', () => {
    render(
      <MemoryRouter>
        <DetailEntreeAudit entree={entree} entiteExiste />
      </MemoryRouter>,
    );
    const ligne = screen.getByRole('row', { name: /Montant/ });
    expect(espaces(within(ligne).getAllByRole('cell')[0]?.textContent)).toBe('50,00 €');
    expect(espaces(within(ligne).getAllByRole('cell')[1]?.textContent)).toBe('80,00 €');
    expect(screen.getByRole('link', { name: 'Ouvrir l’élément concerné' })).toHaveAttribute('href', '/depots/d1');
    // La version (champ technique) est repliée par défaut.
    expect(screen.queryByRole('row', { name: /Version/ })).not.toBeInTheDocument();
  });

  it('signale un élément supprimé définitivement', () => {
    render(
      <MemoryRouter>
        <DetailEntreeAudit entree={entree} entiteExiste={false} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link', { name: /Ouvrir/ })).not.toBeInTheDocument();
    expect(screen.getByText(/n’existe plus/)).toBeInTheDocument();
  });
});

function Position() {
  const l = useLocation();
  return <span data-testid="url">{l.pathname + l.search}</span>;
}

describe('PageAudit', () => {
  beforeEach(async () => {
    await viderBase();
  });

  it('liste le journal du plus récent au plus ancien et déplie le diff avant / après', async () => {
    const user = userEvent.setup();
    const depot = await creerDepot({ dateHeure: new Date().toISOString(), montantCentimes: 5_000, repartition: [{ operateur: 'WU', montantCentimes: 5_000 }] });
    await modifierDepot(depot.id, { montantCentimes: 8_000, repartition: [{ operateur: 'WU', montantCentimes: 8_000 }] }, { versionAttendue: depot.version });

    render(
      <FournisseurToasts>
        <MemoryRouter initialEntries={['/audit']}>
          <Position />
          <Routes>
            <Route path="/audit" element={<PageAudit />} />
          </Routes>
        </MemoryRouter>
      </FournisseurToasts>,
    );
    const liste = await screen.findByRole('list', { name: 'Entrées du journal' });
    const elements = within(liste).getAllByRole('listitem');
    expect(elements).toHaveLength(2);
    expect(elements[0]).toHaveTextContent('Modification');
    expect(elements[1]).toHaveTextContent('Création');

    await user.click(within(elements[0]!).getByRole('button', { name: 'Voir le détail' }));
    const ligne = await screen.findByRole('row', { name: /Montant/ });
    expect(espaces(within(ligne).getAllByRole('cell')[0]?.textContent)).toBe('50,00 €');
    expect(espaces(within(ligne).getAllByRole('cell')[1]?.textContent)).toBe('80,00 €');
    expect(await screen.findByRole('link', { name: 'Ouvrir l’élément concerné' })).toHaveAttribute('href', `/depots/${depot.id}`);
  });

  it('synchronise les filtres avec l’URL et filtre le journal', async () => {
    const user = userEvent.setup();
    await creerDepot({ dateHeure: new Date().toISOString(), montantCentimes: 5_000, repartition: [{ operateur: 'WU', montantCentimes: 5_000 }] });
    render(
      <FournisseurToasts>
        <MemoryRouter initialEntries={[`/audit?action=suppression&debut=${aujourdhui()}`]}>
          <Position />
          <Routes>
            <Route path="/audit" element={<PageAudit />} />
          </Routes>
        </MemoryRouter>
      </FournisseurToasts>,
    );
    expect(await screen.findByText(/Aucune entrée ne correspond/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Action'), '');
    await waitFor(() => expect(screen.getByTestId('url').textContent).not.toContain('action='));
    expect(await screen.findByRole('list', { name: 'Entrées du journal' })).toBeInTheDocument();
  });
});
