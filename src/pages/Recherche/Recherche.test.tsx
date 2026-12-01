import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, viderBase } from '@/donnees/db';
import { fabriquerDepot, fabriquerOperation } from '@/test/fabriques';
import PageRecherche from './index';
import {
  decouperSurlignage,
  filtresRechercheDepuisUrl,
  filtresRechercheVersUrl,
  FILTRES_RECHERCHE_VIDES,
  montantDepuisUrl,
  reconnaitreMontant,
  rechercherDepots,
  rechercherOperations,
} from './recherche';

describe('reconnaitreMontant', () => {
  it('reconnaît « 150 », « 150,00 » et les formes usuelles', () => {
    expect(reconnaitreMontant('150')).toBe(15_000);
    expect(reconnaitreMontant('150,00')).toBe(15_000);
    expect(reconnaitreMontant(' 1 234,5 € ')).toBe(123_450);
    expect(reconnaitreMontant('150 EUR')).toBe(15_000);
  });

  it('ne prend pas une référence ou un nom pour un montant', () => {
    expect(reconnaitreMontant('')).toBeNull();
    expect(reconnaitreMontant('MTCN123')).toBeNull();
    expect(reconnaitreMontant('Dupont')).toBeNull();
    expect(reconnaitreMontant('12-34')).toBeNull();
  });
});

describe('état de la recherche ⇄ URL', () => {
  it('fait l’aller-retour des filtres', () => {
    const f = { ...FILTRES_RECHERCHE_VIDES, q: 'dupont', debut: '2026-12-01', operateur: 'RIA', type: 'ENVOI', statut: 'validee', min: '100.00', max: '250.50', element: 'operations' as const };
    const url = filtresRechercheVersUrl(f);
    expect(url.get('q')).toBe('dupont');
    expect(url.get('min')).toBe('100.00');
    expect(filtresRechercheDepuisUrl(url)).toEqual(f);
  });

  it('omet les valeurs par défaut et ignore les valeurs invalides', () => {
    expect(filtresRechercheVersUrl(FILTRES_RECHERCHE_VIDES).toString()).toBe('');
    const f = filtresRechercheDepuisUrl(new URLSearchParams('operateur=XX&type=Z&debut=hier&min=abc&element=bizarre'));
    expect(f).toEqual(FILTRES_RECHERCHE_VIDES);
    expect(montantDepuisUrl('150.00')).toBe(15_000);
  });
});

describe('decouperSurlignage', () => {
  it('trouve le terme sans tenir compte de la casse ni des accents', () => {
    expect(decouperSurlignage('Règlement Élodie', 'elodie')).toEqual([
      { texte: 'Règlement ', trouve: false },
      { texte: 'Élodie', trouve: true },
    ]);
    expect(decouperSurlignage('abcabc', 'bc')).toEqual([
      { texte: 'a', trouve: false },
      { texte: 'bc', trouve: true },
      { texte: 'a', trouve: false },
      { texte: 'bc', trouve: true },
    ]);
    expect(decouperSurlignage('rien', '')).toEqual([{ texte: 'rien', trouve: false }]);
  });
});

async function semer() {
  await viderBase();
  await db.operations.bulkAdd([
    fabriquerOperation({ id: 'op-a', operateur: 'WU', type: 'ENVOI', montantCentimes: 15_000, reference: 'REF-001', client: 'Dupont', dateHeure: '2026-12-01T10:00:00.000Z' }),
    fabriquerOperation({ id: 'op-b', operateur: 'RIA', type: 'RECEPTION', montantCentimes: 8_000, reference: 'REF-150', client: 'Martin', dateHeure: '2026-12-01T11:00:00.000Z' }),
    fabriquerOperation({ id: 'op-c', operateur: 'MG', type: 'ENVOI', montantCentimes: 2_000, commentaire: 'Pour Élodie', dateHeure: '2026-11-20T09:00:00.000Z' }),
  ]);
  await db.depots.add(fabriquerDepot({ id: 'dep-a', banque: 'Crédit Mutuel', repartition: [{ operateur: 'WU', montantCentimes: 15_000 }], dateHeure: '2026-12-01T16:00:00.000Z' }));
}

describe('requêtes de recherche', () => {
  beforeEach(semer);

  it('trouve par montant saisi (150 ou 150,00) et aussi par texte contenant 150', async () => {
    for (const saisie of ['150', '150,00']) {
      const r = await rechercherOperations({ ...FILTRES_RECHERCHE_VIDES, q: saisie }, 50);
      expect(r.elements.map((o) => o.id)).toEqual(saisie === '150' ? ['op-b', 'op-a'] : ['op-a']);
    }
  });

  it('combine les filtres et pagine', async () => {
    const r = await rechercherOperations({ ...FILTRES_RECHERCHE_VIDES, operateur: 'WU', debut: '2026-12-01', min: '100.00' }, 50);
    expect(r.elements.map((o) => o.id)).toEqual(['op-a']);
    const tout = await rechercherOperations(FILTRES_RECHERCHE_VIDES, 2);
    expect(tout.total).toBe(3);
    expect(tout.elements).toHaveLength(2);
  });

  it('cherche aussi dans les dépôts, avec montant et exclusion par type', async () => {
    expect((await rechercherDepots({ ...FILTRES_RECHERCHE_VIDES, q: '150' }, 50)).total).toBe(1);
    expect((await rechercherDepots({ ...FILTRES_RECHERCHE_VIDES, q: 'credit' }, 50)).total).toBe(1);
    expect((await rechercherDepots({ ...FILTRES_RECHERCHE_VIDES, type: 'ENVOI' }, 50)).total).toBe(0);
    expect((await rechercherDepots({ ...FILTRES_RECHERCHE_VIDES, max: '100.00' }, 50)).total).toBe(0);
  });
});

function Position() {
  const l = useLocation();
  return <span data-testid="url">{l.pathname + l.search}</span>;
}

function monter(entree: string) {
  return render(
    <MemoryRouter initialEntries={[entree]}>
      <Position />
      <Routes>
        <Route path="/recherche" element={<PageRecherche />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('PageRecherche', () => {
  beforeEach(semer);

  it('lit les filtres dans l’URL, affiche le compteur et met le terme en évidence', async () => {
    monter('/recherche?q=dupont&operateur=WU');
    const tableau = await screen.findByRole('table', { name: 'Opérations trouvées' });
    expect(within(tableau).getByText('Dupont').tagName).toBe('MARK');
    expect(screen.getByRole('status')).toHaveTextContent('1 résultat');
    expect(screen.getByLabelText('Rechercher')).toHaveValue('dupont');
    expect(screen.getByLabelText('Opérateur')).toHaveValue('WU');
  });

  it('écrit les filtres dans l’URL (saisie différée et sélecteurs)', async () => {
    const user = userEvent.setup();
    monter('/recherche');
    await screen.findByRole('table', { name: 'Opérations trouvées' });
    await user.type(screen.getByLabelText('Rechercher'), '150');
    await waitFor(() => expect(screen.getByTestId('url').textContent).toBe('/recherche?q=150'));
    expect(screen.getByText(/aussi cherché comme montant : 150,00/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Type'), 'ENVOI');
    await waitFor(() => expect(screen.getByTestId('url').textContent).toBe('/recherche?q=150&type=ENVOI'));
    // Résultat : seul l’envoi de 150,00 € ; la réception REF-150 et le dépôt sont exclus par le type.
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1 résultat'));
  });

  it('propose un état vide utile', async () => {
    monter('/recherche?q=introuvable');
    expect(await screen.findByText('Aucun résultat pour « introuvable »')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Effacer la recherche/ })).toBeInTheDocument();
  });
});
