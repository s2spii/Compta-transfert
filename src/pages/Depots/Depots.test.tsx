import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aujourdhui } from '@/domaine/dates';
import { db, viderBase } from '@/donnees/db';
import { modifierDepot } from '@/donnees/depots';
import { useDepot } from '@/donnees/hooks';
import { fabriquerDepot, fabriquerOperation } from '@/test/fabriques';
import { FournisseurToasts } from '@/ui/Toasts';
import { ComparaisonDepots } from './ComparaisonDepots';
import { FormulaireDepot } from './FormulaireDepot';
import { PieceJointeVue } from './PieceJointe';

const espaces = (s: string | null) => (s ?? '').replace(/[\u00a0\u202f]/g, ' ');

function monter(element: React.ReactElement) {
  const routeur = createMemoryRouter([{ path: '*', element }], { initialEntries: ['/depots/nouveau'] });
  return render(
    <FournisseurToasts>
      <RouterProvider router={routeur} />
    </FournisseurToasts>,
  );
}

beforeEach(async () => {
  await viderBase();
  localStorage.clear();
});
afterEach(() => localStorage.clear());

describe('FormulaireDepot — répartition', () => {
  it('affiche le reste à répartir et bloque l’enregistrement tant que la somme est fausse', async () => {
    const user = userEvent.setup();
    monter(<FormulaireDepot />);
    await user.type(screen.getByLabelText(/Montant déposé/), '100');
    await user.click(screen.getByRole('button', { name: /Répartir entre plusieurs opérateurs/ }));
    await user.type(screen.getByLabelText('Western Union'), '60');

    const statut = screen.getByRole('status', { name: '' });
    expect(espaces(statut.textContent)).toContain('40,00 €');
    expect(screen.getByRole('button', { name: 'Enregistrer le dépôt' })).toBeDisabled();

    await user.type(screen.getByLabelText('RIA'), '40');
    await waitFor(() => expect(espaces(screen.getAllByRole('status').map((s) => s.textContent).join(' '))).toContain('0,00 €'));
    const enregistrer = screen.getByRole('button', { name: 'Enregistrer le dépôt' });
    expect(enregistrer).toBeEnabled();
    await user.click(enregistrer);

    await waitFor(async () => expect(await db.depots.count()).toBe(1));
    const depot = (await db.depots.toArray())[0]!;
    expect(depot.montantCentimes).toBe(10_000);
    expect(depot.repartition).toEqual([
      { operateur: 'WU', montantCentimes: 6_000 },
      { operateur: 'RIA', montantCentimes: 4_000 },
    ]);
  });
});

describe('FormulaireDepot — compte masqué', () => {
  it('ne conserve que les 4 derniers caractères, en base comme en brouillon', async () => {
    const user = userEvent.setup();
    monter(<FormulaireDepot />);
    await user.type(screen.getByLabelText(/Montant déposé/), '50');
    const compte = screen.getByLabelText('Compte');
    await user.type(compte, 'FR76 3000 6000 0112 3456 7890 189');
    await user.tab();
    expect(compte).toHaveValue('•••• 0189');

    await user.click(screen.getByRole('button', { name: 'Enregistrer le dépôt' }));
    await waitFor(async () => expect(await db.depots.count()).toBe(1));
    const depot = (await db.depots.toArray())[0]!;
    expect(depot.compteMasque).toBe('•••• 0189');
    expect(JSON.stringify(depot)).not.toContain('3000');
    expect(JSON.stringify({ ...localStorage })).not.toContain('3000 6000');
  });

  it('en modification, vider le champ efface le compte enregistré', async () => {
    const user = userEvent.setup();
    const existant = fabriquerDepot({ compteMasque: '•••• 4821', banque: 'Banque du quartier', reference: 'BORD-1' });
    await db.depots.add(existant);
    let termine = false;
    monter(<FormulaireDepot depot={existant} onTermine={() => (termine = true)} />);
    const compte = screen.getByLabelText('Compte');
    expect(compte).toHaveValue('•••• 4821');
    await user.clear(compte);
    await user.clear(screen.getByLabelText('Banque'));
    await user.click(screen.getByRole('button', { name: 'Enregistrer les modifications' }));

    await waitFor(() => expect(termine).toBe(true));
    const depot = await db.depots.get(existant.id);
    expect(depot).not.toHaveProperty('compteMasque');
    expect(depot).not.toHaveProperty('banque');
    expect(depot?.reference).toBe('BORD-1');
    expect(depot?.version).toBe(existant.version + 1);
  });

  it('ne met jamais le numéro de compte dans le brouillon', async () => {
    const user = userEvent.setup();
    monter(<FormulaireDepot />);
    await user.type(screen.getByLabelText('Banque'), 'Crédit Mutuel');
    await user.type(screen.getByLabelText('Compte'), '12345678901');
    // Le brouillon est enregistré après une courte pause de frappe.
    await waitFor(() => expect(JSON.stringify(Object.entries(localStorage))).toContain('Crédit Mutuel'), { timeout: 2000 });
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain('12345678901');
  });
});

describe('FormulaireDepot — version figée à l’ouverture (revue #7)', () => {
  function Hote({ id }: { id: string }) {
    // Comme la page de détail : le dépôt est relu en direct (useLiveQuery).
    const depot = useDepot(id);
    if (!depot) return null;
    return <FormulaireDepot depot={depot} onTermine={() => undefined} />;
  }

  it('refuse d’écraser une modification faite entre-temps ailleurs', async () => {
    const user = userEvent.setup();
    const existant = fabriquerDepot({ banque: 'Banque A', montantCentimes: 5_000 });
    await db.depots.add(existant);
    monter(<Hote id={existant.id} />);
    const banque = await screen.findByLabelText('Banque');
    // Pendant l'édition, un autre onglet modifie le dépôt (version + 1).
    await modifierDepot(existant.id, { commentaire: 'Modifié ailleurs' });
    await waitFor(async () => expect((await db.depots.get(existant.id))?.version).toBe(existant.version + 1));
    await user.clear(banque);
    await user.type(banque, 'Banque B');
    await user.click(screen.getByRole('button', { name: 'Enregistrer les modifications' }));
    expect(await screen.findByText(/modifié entre-temps/i)).toBeInTheDocument();
    const enBase = await db.depots.get(existant.id);
    expect(enBase?.banque).toBe('Banque A');
    expect(enBase?.commentaire).toBe('Modifié ailleurs');
  });
});

describe('FormulaireDepot — dépôt antérieur à une clôture (D-19)', () => {
  it('demande confirmation en nommant la journée clôturée suivante', async () => {
    const { cloturerJournee } = await import('@/donnees/journees');
    const { decalerJour, formaterJour } = await import('@/domaine/dates');
    const hier = decalerJour(aujourdhui(), -1);
    await cloturerJournee(hier);
    const user = userEvent.setup();
    monter(<FormulaireDepot jour={decalerJour(aujourdhui(), -2)} />);
    await user.type(screen.getByRole('textbox', { name: /Montant déposé/ }), '50');
    await user.click(screen.getByRole('button', { name: 'Enregistrer le dépôt' }));
    const dialogue = await screen.findByRole('dialog', { name: /antérieure à une clôture/i });
    expect(dialogue).toHaveTextContent(formaterJour(hier));
    await user.click(within(dialogue).getByRole('button', { name: 'Annuler' }));
    expect(await db.depots.count()).toBe(0);
  });
});

describe('FormulaireDepot — double déclenchement (revue K, défaut n° 2)', () => {
  it('un double clic sur « Enregistrer le dépôt » ne crée qu’un seul dépôt', async () => {
    const user = userEvent.setup();
    monter(<FormulaireDepot />);
    await user.type(screen.getByLabelText(/Montant déposé/), '100');
    await user.dblClick(screen.getByRole('button', { name: 'Enregistrer le dépôt' }));
    await waitFor(async () => expect(await db.depots.count()).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 300));
    expect(await db.depots.count()).toBe(1);
  });

  it('deux soumissions dans la même tâche (avant tout rendu) ne créent qu’un seul dépôt', async () => {
    const user = userEvent.setup();
    monter(<FormulaireDepot />);
    await user.type(screen.getByLabelText(/Montant déposé/), '100');
    const bouton = screen.getByRole('button', { name: 'Enregistrer le dépôt' });
    bouton.click();
    bouton.click();
    await waitFor(async () => expect(await db.depots.count()).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 300));
    expect(await db.depots.count()).toBe(1);
  });

  it('après « Annuler » dans la confirmation D-19, le formulaire peut être soumis à nouveau', async () => {
    const { cloturerJournee } = await import('@/donnees/journees');
    const { decalerJour } = await import('@/domaine/dates');
    await cloturerJournee(decalerJour(aujourdhui(), -1));
    const user = userEvent.setup();
    monter(<FormulaireDepot jour={decalerJour(aujourdhui(), -2)} />);
    await user.type(screen.getByRole('textbox', { name: /Montant déposé/ }), '50');
    const bouton = screen.getByRole('button', { name: 'Enregistrer le dépôt' });
    await user.click(bouton);
    await user.click(within(await screen.findByRole('dialog', { name: /antérieure à une clôture/i })).getByRole('button', { name: 'Annuler' }));
    await user.click(bouton);
    await user.click(within(await screen.findByRole('dialog', { name: /antérieure à une clôture/i })).getByRole('button', { name: 'Enregistrer quand même' }));
    await waitFor(async () => expect(await db.depots.count()).toBe(1));
  });
});

describe('FormulaireDepot — justificatif', () => {
  it('refuse un fichier de plus de 10 Mo et n’affiche pas d’aperçu', async () => {
    const user = userEvent.setup();
    monter(<FormulaireDepot />);
    const lourd = new File(['x'], 'bordereau.jpg', { type: 'image/jpeg' });
    Object.defineProperty(lourd, 'size', { value: 11 * 1024 * 1024 });
    await user.upload(screen.getByLabelText('Choisir un justificatif (photo ou PDF)'), lourd);
    expect(await screen.findByRole('alert')).toHaveTextContent(/trop lourd/);
    expect(screen.queryByText('bordereau.jpg')).not.toBeInTheDocument();
  });

  it('accepte un PDF raisonnable', async () => {
    const user = userEvent.setup();
    monter(<FormulaireDepot />);
    await user.upload(screen.getByLabelText('Choisir un justificatif (photo ou PDF)'), new File(['%PDF'], 'releve.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText('releve.pdf')).toBeInTheDocument();
  });

  it('propose la prise de photo avec la caméra arrière sur mobile', () => {
    monter(<FormulaireDepot />);
    const champ = screen.getByLabelText('Prendre une photo du justificatif');
    expect(champ).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp,image/heic,image/heif');
    expect(champ).toHaveAttribute('capture', 'environment');
  });

  it('n’accepte que JPEG, PNG, WebP, HEIC/HEIF et PDF : un SVG est refusé (#17)', async () => {
    const user = userEvent.setup({ applyAccept: false });
    monter(<FormulaireDepot />);
    const champ = screen.getByLabelText('Choisir un justificatif (photo ou PDF)');
    expect(champ).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf');
    await user.upload(champ, new File(['<svg/>'], 'bordereau.svg', { type: 'image/svg+xml' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/JPEG, PNG, WebP, HEIC.*PDF/);
    expect(screen.queryByText('bordereau.svg')).not.toBeInTheDocument();
  });

  it('un justificatif d’un type hors liste (données anciennes) n’est jamais ouvert : téléchargement forcé (#17)', async () => {
    const creer = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:faux');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    try {
      await db.piecesJointes.add({ id: 'pj-svg', nom: 'piege.svg', typeMime: 'image/svg+xml', tailleOctets: 6, contenu: new Blob(['<svg/>'], { type: 'image/svg+xml' }), creeLe: '2026-11-30T10:00:00.000Z' });
      monter(<PieceJointeVue pieceJointeId="pj-svg" />);
      const telecharger = await screen.findByRole('link', { name: /Télécharger/ });
      expect(telecharger).toHaveAttribute('download', 'piege.svg');
      expect(screen.queryByRole('link', { name: /Ouvrir/ })).toBeNull();
      expect(screen.queryByRole('img')).toBeNull();
      // Le contenu est remis au navigateur comme un fichier binaire, jamais comme un SVG.
      const blob = creer.mock.calls.at(-1)?.[0] as Blob;
      expect(blob.type).toBe('application/octet-stream');
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe('ComparaisonDepots', () => {
  it('met en évidence l’écart et l’explique en langage simple', async () => {
    const jour = aujourdhui();
    const dateHeure = new Date().toISOString();
    await db.operations.bulkAdd([
      fabriquerOperation({ operateur: 'RIA', type: 'ENVOI', montantCentimes: 50_000, dateHeure, jour }),
      fabriquerOperation({ operateur: 'RIA', type: 'RECEPTION', montantCentimes: 10_000, dateHeure, jour }),
      fabriquerOperation({ operateur: 'WU', type: 'ENVOI', montantCentimes: 20_000, dateHeure, jour }),
    ]);
    await db.depots.add(fabriquerDepot({ dateHeure, jour, repartition: [{ operateur: 'RIA', montantCentimes: 28_000 }] }));
    await db.depots.add(fabriquerDepot({ dateHeure, jour, repartition: [{ operateur: 'WU', montantCentimes: 20_000 }] }));
    monter(<ComparaisonDepots />);

    // RIA : attendu 400,00 € (500 − 100), déposé 280,00 € → il manque 120,00 €.
    expect(await screen.findByText((t) => espaces(t) === 'Il manque 120,00 € de dépôts pour RIA sur la période.')).toBeInTheDocument();
    expect(screen.queryByText(/pour Western Union/)).not.toBeInTheDocument();
    expect(screen.getAllByText('Il manque').length).toBeGreaterThan(0);
  });

  it('indique que tout correspond quand il n’y a pas d’écart', async () => {
    const dateHeure = new Date().toISOString();
    await db.operations.add(fabriquerOperation({ operateur: 'MG', type: 'ENVOI', montantCentimes: 30_000, dateHeure, jour: aujourdhui() }));
    await db.depots.add(fabriquerDepot({ dateHeure, jour: aujourdhui(), repartition: [{ operateur: 'MG', montantCentimes: 30_000 }] }));
    monter(<ComparaisonDepots />);
    expect(await screen.findByText(/correspondent aux mouvements attendus/)).toBeInTheDocument();
  });
});
