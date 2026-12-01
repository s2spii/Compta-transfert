import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { agregerParPeriode, journalBalance } from '@/domaine/calculs/balances';
import { aujourdhui, decalerJour } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { creerDepot } from '@/donnees/depots';
import { viderBase } from '@/donnees/db';
import { obtenirJournee } from '@/donnees/journees';
import { creerOperation, listerToutesOperations } from '@/donnees/operations';
import { lireParametres } from '@/donnees/parametres';
import { listerTousDepots } from '@/donnees/depots';
import { FournisseurToasts } from '@/ui/Toasts';
import { fabriquerDepot, fabriquerOperation, parametres } from '@/test/fabriques';
import PageBalances from './index';
import { compterFiltresActifs, construireLignesHistorique, filtrerHistorique, FILTRES_HISTORIQUE_VIDES } from './historique';
import { construirePoints, periodeGraphique } from './EvolutionBalance';

// Recharts n'est pas l'objet du test (ResizeObserver absent de jsdom) : on vérifie les données transmises.
vi.mock('./GraphiqueBalance', () => ({
  default: ({ points, visibles }: { points: unknown[]; visibles: ReadonlySet<string> }) => (
    <div data-testid="graphique" data-points={points.length} data-series={[...visibles].join(',')} />
  ),
}));

/** Quelques minutes avant maintenant : reste sur la journée courante (sauf à minuit pile). */
const aujourdhuiIso = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const texte = (el: HTMLElement) => el.textContent ?? '';

function afficher() {
  return render(
    <MemoryRouter>
      <FournisseurToasts>
        <PageBalances />
      </FournisseurToasts>
    </MemoryRouter>,
  );
}

async function semer() {
  await creerOperation({ dateHeure: aujourdhuiIso(5), operateur: 'WU', type: 'ENVOI', montantCentimes: 10_000, reference: 'WU-001' });
  await creerOperation({ dateHeure: aujourdhuiIso(4), operateur: 'RIA', type: 'ENVOI', montantCentimes: 4_000, reference: 'RIA-777' });
  await creerOperation({ dateHeure: aujourdhuiIso(3), operateur: 'WU', type: 'RECEPTION', montantCentimes: 2_500 });
  await creerOperation({ dateHeure: aujourdhuiIso(2), operateur: 'MG', type: 'ENVOI', montantCentimes: 3_000, statut: 'brouillon', reference: 'MG-BROUILLON' });
  await creerDepot({ dateHeure: aujourdhuiIso(1), montantCentimes: 1_000, repartition: [{ operateur: 'WU', montantCentimes: 1_000 }] });
}

beforeEach(async () => {
  await viderBase();
});

describe('historique (logique)', () => {
  const p = parametres();
  const ops = [
    fabriquerOperation({ id: 'a', operateur: 'WU', type: 'ENVOI', montantCentimes: 10_000, reference: 'AB-12', dateHeure: '2026-11-20T09:00:00.000Z' }),
    fabriquerOperation({ id: 'b', operateur: 'RIA', type: 'RECEPTION', montantCentimes: 2_000, dateHeure: '2026-11-21T09:00:00.000Z' }),
    fabriquerOperation({ id: 'c', operateur: 'MG', type: 'ENVOI', montantCentimes: 500, statut: 'brouillon', dateHeure: '2026-11-21T10:00:00.000Z' }),
    fabriquerOperation({ id: 'd', operateur: 'MG', type: 'ENVOI', montantCentimes: 700, statut: 'annulee', dateHeure: '2026-11-22T10:00:00.000Z' }),
  ];
  const depots = [fabriquerDepot({ id: 'x', repartition: [{ operateur: 'WU', montantCentimes: 3_000 }], dateHeure: '2026-11-22T16:00:00.000Z' })];
  const lignes = construireLignesHistorique(journalBalance(ops, depots, p), ops, depots, p);

  it('explique chaque variation et marque les lignes non comptées', () => {
    const comptees = lignes.filter((l) => l.comptee);
    expect(comptees.map((l) => l.variationCentimes)).toEqual([10_000, -2_000, -3_000]);
    expect(comptees.at(-1)?.balanceGlobaleApresCentimes).toBe(5_000);
    expect(lignes.filter((l) => !l.comptee).map((l) => l.motifNonComptee)).toEqual(['Brouillon', 'Annulée']);
  });

  it('applique des filtres combinables', () => {
    const f = FILTRES_HISTORIQUE_VIDES;
    expect(filtrerHistorique(lignes, f)).toHaveLength(3);
    expect(filtrerHistorique(lignes, { ...f, operateur: 'WU' })).toHaveLength(2);
    expect(filtrerHistorique(lignes, { ...f, nature: 'DEPOT' })).toHaveLength(1);
    expect(filtrerHistorique(lignes, { ...f, debut: '2026-11-21', fin: '2026-11-21' })).toHaveLength(1);
    expect(filtrerHistorique(lignes, { ...f, montantMinCentimes: 5_000 })).toHaveLength(1);
    expect(filtrerHistorique(lignes, { ...f, montantMaxCentimes: 2_500 })).toHaveLength(1);
    expect(filtrerHistorique(lignes, { ...f, reference: 'ab12' })).toHaveLength(1);
    expect(filtrerHistorique(lignes, { ...f, operateur: 'WU', nature: 'ENVOI', reference: 'ab-12' })).toHaveLength(1);
    expect(filtrerHistorique(lignes, { ...f, statut: 'brouillon' }).map((l) => l.sourceId)).toEqual(['c']);
    expect(filtrerHistorique(lignes, { ...f, statut: 'annulee' }).map((l) => l.sourceId)).toEqual(['d']);
    expect(filtrerHistorique(lignes, { ...f, statut: 'tous' })).toHaveLength(5);
    expect(compterFiltresActifs({ ...f, operateur: 'WU', statut: 'tous', montantMinCentimes: 1 })).toBe(3);
  });
});

describe('page Balances', () => {
  it('affiche les balances courantes issues du domaine', async () => {
    await semer();
    afficher();
    const operations = await listerToutesOperations();
    const depots = await listerTousDepots();
    const journal = journalBalance(operations, depots, await lireParametres());
    const globale = journal.at(-1)?.balanceGlobaleApresCentimes ?? 0;
    expect(globale).toBe(10_000 + 4_000 - 2_500 - 1_000);
    await waitFor(() => {
      const total = screen.getByRole('heading', { name: 'Total', level: 3 }).closest('article');
      expect(texte(total as HTMLElement)).toContain(formaterMontant(globale));
    });
  });

  it('bascule la granularité du graphique jour / semaine / mois', async () => {
    await semer();
    afficher();
    const graphique = await screen.findByTestId('graphique');
    expect(graphique).toHaveAttribute('data-points', '30');
    const tableau = () => screen.getByRole('table', { name: /Balances de fin de période/, hidden: true });
    expect(within(tableau()).getAllByRole('row', { hidden: true })).toHaveLength(31);

    await userEvent.click(screen.getByRole('button', { name: 'Mois' }));
    expect(screen.getByRole('button', { name: 'Mois' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Jour' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('graphique')).toHaveAttribute('data-points', '12');
    expect(within(tableau()).getAllByRole('row', { hidden: true })).toHaveLength(13);

    await userEvent.click(screen.getByRole('button', { name: 'Semaine' }));
    const nb = Number(screen.getByTestId('graphique').getAttribute('data-points'));
    expect(nb).toBeGreaterThanOrEqual(12);
    expect(nb).toBeLessThanOrEqual(13);

    // Masquer une série la retire du graphique (au moins une série reste affichée).
    await userEvent.click(screen.getByRole('button', { name: 'RIA' }));
    expect(screen.getByTestId('graphique').getAttribute('data-series')).not.toContain('RIA');
  });

  it('construit les points à partir du domaine', () => {
    const maintenant = new Date('2026-12-01T12:00:00');
    const journal = journalBalance([fabriquerOperation({ dateHeure: '2026-11-25T10:00:00.000Z', montantCentimes: 5_000 })], [], parametres());
    const points = construirePoints(journal, 'jour', maintenant);
    const { debut, fin } = periodeGraphique('jour', maintenant);
    expect(points).toHaveLength(30);
    expect(points.at(-1)?.global).toBe(5_000);
    expect(points).toHaveLength(agregerParPeriode(journal, 'jour', { remplirTrous: true, debut, fin }).length);
    expect(decalerJour(aujourdhui(maintenant), -29)).toBe(debut);
  });

  it('filtre l’historique et affiche les opérations non comptées', async () => {
    await semer();
    afficher();
    const compteur = await screen.findByText(/\d+ mouvements?/, { selector: 'p' });
    await waitFor(() => expect(texte(compteur)).toContain('4 mouvements'));

    await userEvent.selectOptions(screen.getByLabelText('Opérateur', { selector: 'select' }), 'WU');
    await waitFor(() => expect(texte(screen.getByText(/\d+ mouvements?/, { selector: 'p' }))).toContain('3 mouvements'));

    await userEvent.selectOptions(screen.getByLabelText('Opérateur', { selector: 'select' }), '');
    await userEvent.type(screen.getByLabelText('Référence ou MTCN'), 'ria777');
    await waitFor(() => expect(texte(screen.getByText(/\d+ mouvements?/, { selector: 'p' }))).toContain('1 mouvement'));

    // Statut « Brouillons » : l'opération apparaît, marquée non comptée, au lieu d'un résultat vide.
    await userEvent.clear(screen.getByLabelText('Référence ou MTCN'));
    await userEvent.selectOptions(screen.getByLabelText('Statut', { selector: 'select' }), 'brouillon');
    await waitFor(() => expect(screen.getAllByText('Non comptée').length).toBeGreaterThan(0));
    expect(screen.getByRole('note')).toHaveTextContent('Seules les opérations validées font varier la balance');
  });

  it('enregistre une balance constatée et affiche l’écart immédiatement', async () => {
    await semer();
    afficher();
    const champ = await screen.findByLabelText('Constatée Western Union');
    // Calculée WU = 100 − 25 − 10 = 65 € ; on saisit 60 € : écart de −5 €.
    await userEvent.type(champ, '60,00');
    await userEvent.tab();
    const carte = champ.closest('div.rounded-champ') as HTMLElement;
    await waitFor(() => expect(texte(carte)).toContain(formaterMontant(-500, 'EUR', { signe: 'toujours' })));
    expect(texte(carte)).toContain('Écart à vérifier');

    await userEvent.click(screen.getByRole('button', { name: 'Enregistrer la balance constatée' }));
    await waitFor(async () => expect((await obtenirJournee(aujourdhui())).balancesConstatees.WU).toBe(6_000));
  });

  it('bloque l’enregistrement tant qu’une constatée est illisible, sans effacer la valeur (#13)', async () => {
    const { saisirConstatee } = await import('@/donnees/journees');
    await semer();
    await saisirConstatee(aujourdhui(), { WU: 6_000 });
    afficher();
    const champ = await screen.findByLabelText('Constatée Western Union');
    await waitFor(() => expect(champ).toHaveValue('60,00'));
    await userEvent.clear(champ);
    await userEvent.type(champ, '1 2');
    const bouton = screen.getByRole('button', { name: 'Enregistrer la balance constatée' });
    expect(bouton).toBeDisabled();
    expect(screen.getAllByRole('alert').some((a) => /Montant illisible pour Western Union/.test(texte(a)))).toBe(true);
    await userEvent.click(bouton);
    expect((await obtenirJournee(aujourdhui())).balancesConstatees.WU).toBe(6_000);
  });
});
