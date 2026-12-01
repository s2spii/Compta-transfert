import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, viderBase } from '@/donnees/db';
import { creerOperation } from '@/donnees/operations';
import PageNouvelleOperation from './Nouvelle';
import { rendreAvecRoutes } from './outilsTest';

const routes = [
  { path: '/operations/nouvelle', Component: PageNouvelleOperation },
  { path: '/operations', Component: () => <p>Liste des opérations</p> },
  { path: '/journee/:jour', Component: () => <p>Écran journée</p> },
];

beforeEach(async () => {
  localStorage.clear();
  await viderBase();
});

async function saisirRapide(utilisateur: ReturnType<typeof userEvent.setup>, operateur = 'Western Union', montant = '120,50') {
  await utilisateur.click(await screen.findByRole('radio', { name: operateur }));
  await utilisateur.click(screen.getByRole('radio', { name: 'Envoi' }));
  await utilisateur.type(screen.getByRole('textbox', { name: /^Montant/ }), montant);
}

describe('Nouvelle opération', () => {
  it('donne le focus au montant et enregistre en trois gestes (opérateur, type, montant)', async () => {
    const utilisateur = userEvent.setup();
    const routeur = rendreAvecRoutes(routes, '/operations/nouvelle');
    expect(await screen.findByRole('textbox', { name: /^Montant/ })).toHaveFocus();

    await saisirRapide(utilisateur);
    await utilisateur.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(routeur.state.location.pathname).toBe('/operations'));
    const operations = await db.operations.toArray();
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({ operateur: 'WU', type: 'ENVOI', montantCentimes: 12_050, statut: 'validee' });
    expect(await screen.findByText('Opération enregistrée')).toBeInTheDocument();
  });

  it('affiche les erreurs de validation à côté des champs et n’écrit rien', async () => {
    const utilisateur = userEvent.setup();
    rendreAvecRoutes(routes, '/operations/nouvelle');
    await utilisateur.click(await screen.findByRole('button', { name: 'Enregistrer' }));

    expect(await screen.findByText('Choisissez un opérateur.')).toBeInTheDocument();
    expect(screen.getByText('Choisissez envoi ou réception.')).toBeInTheDocument();
    expect(screen.getByText('Saisissez le montant.')).toBeInTheDocument();
    expect(await db.operations.count()).toBe(0);
  });

  it('pré-remplit opérateur et type depuis l’URL', async () => {
    rendreAvecRoutes(routes, '/operations/nouvelle?operateur=RIA&type=RECEPTION');
    expect(await screen.findByRole('radio', { name: 'RIA' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Réception / retrait' })).toBeChecked();
  });

  it('« Enregistrer et saisir une autre » garde opérateur et type, vide le montant et redonne le focus', async () => {
    const utilisateur = userEvent.setup();
    const routeur = rendreAvecRoutes(routes, '/operations/nouvelle');
    await saisirRapide(utilisateur, 'MoneyGram', '50');
    await utilisateur.click(screen.getByRole('button', { name: 'Enregistrer et saisir une autre' }));

    await waitFor(() => expect(db.operations.count()).resolves.toBe(1));
    const montant = screen.getByRole('textbox', { name: /^Montant/ });
    await waitFor(() => expect(montant).toHaveValue(''));
    expect(montant).toHaveFocus();
    expect(screen.getByRole('radio', { name: 'MoneyGram' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Envoi' })).toBeChecked();
    expect(routeur.state.location.pathname).toBe('/operations/nouvelle');
  });

  it('demande confirmation en cas de doublon fort, puis enregistre quand même', async () => {
    await creerOperation({ dateHeure: new Date().toISOString(), operateur: 'WU', type: 'ENVOI', montantCentimes: 8_000, mtcn: '123-456-7890' });
    const utilisateur = userEvent.setup();
    rendreAvecRoutes(routes, '/operations/nouvelle');
    await saisirRapide(utilisateur, 'Western Union', '80');
    await utilisateur.click(screen.getByRole('button', { name: 'Plus de détails' }));
    await utilisateur.type(screen.getByRole('textbox', { name: 'MTCN' }), '1234567890');
    await utilisateur.click(screen.getByRole('button', { name: 'Enregistrer' }));

    const dialogue = await screen.findByRole('dialog');
    expect(within(dialogue).getByText('Doublon quasi certain')).toBeInTheDocument();
    expect(within(dialogue).getByText(/Western Union — Envoi/)).toBeInTheDocument();
    expect(await db.operations.count()).toBe(1);

    await utilisateur.click(within(dialogue).getByRole('button', { name: 'Enregistrer quand même' }));
    await waitFor(() => expect(db.operations.count()).resolves.toBe(2));
  });

  it('ne crée rien si l’utilisateur annule devant un doublon', async () => {
    await creerOperation({ dateHeure: new Date().toISOString(), operateur: 'RIA', type: 'RECEPTION', montantCentimes: 2_500 });
    const utilisateur = userEvent.setup();
    rendreAvecRoutes(routes, '/operations/nouvelle');
    await utilisateur.click(await screen.findByRole('radio', { name: 'RIA' }));
    await utilisateur.click(screen.getByRole('radio', { name: 'Réception / retrait' }));
    await utilisateur.type(screen.getByRole('textbox', { name: /^Montant/ }), '25');
    await utilisateur.click(screen.getByRole('button', { name: 'Enregistrer' }));

    const dialogue = await screen.findByRole('dialog');
    expect(within(dialogue).getByText('Doublon possible')).toBeInTheDocument();
    await utilisateur.click(within(dialogue).getByRole('button', { name: 'Annuler' }));
    expect(await db.operations.count()).toBe(1);
  });

  it('une opération datée d’avant une journée clôturée demande une confirmation nommant ces journées (D-19)', async () => {
    const { cloturerJournee } = await import('@/donnees/journees');
    const { aujourdhui, decalerJour, formaterJour } = await import('@/domaine/dates');
    const hier = decalerJour(aujourdhui(), -1);
    const avantHier = decalerJour(aujourdhui(), -2);
    await cloturerJournee(hier);
    const utilisateur = userEvent.setup();
    rendreAvecRoutes(routes, `/operations/nouvelle?jour=${avantHier}`);
    await saisirRapide(utilisateur);
    await utilisateur.click(screen.getByRole('button', { name: 'Enregistrer' }));

    const dialogue = await screen.findByRole('dialog', { name: /antérieure à une clôture/i });
    expect(dialogue).toHaveTextContent(`Cette modification changera l’ouverture de la journée clôturée suivante : ${formaterJour(hier)}`);
    await utilisateur.click(within(dialogue).getByRole('button', { name: 'Annuler' }));
    expect(await db.operations.count()).toBe(0);

    await utilisateur.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await utilisateur.click(within(await screen.findByRole('dialog', { name: /antérieure à une clôture/i })).getByRole('button', { name: 'Enregistrer quand même' }));
    await waitFor(async () => expect(await db.operations.count()).toBe(1));
  });

  it('pas de confirmation après la dernière journée clôturée (D-19)', async () => {
    const { cloturerJournee } = await import('@/donnees/journees');
    const { aujourdhui, decalerJour } = await import('@/domaine/dates');
    await cloturerJournee(decalerJour(aujourdhui(), -2));
    const utilisateur = userEvent.setup();
    rendreAvecRoutes(routes, '/operations/nouvelle');
    await saisirRapide(utilisateur);
    await utilisateur.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(async () => expect(await db.operations.count()).toBe(1));
    expect(screen.queryByRole('dialog', { name: /antérieure à une clôture/i })).toBeNull();
  });
});

describe('Nouvelle opération — double déclenchement (revue K, défaut n° 2)', () => {
  it('un double clic sur « Enregistrer » ne crée qu’une seule opération', async () => {
    const utilisateur = userEvent.setup();
    rendreAvecRoutes(routes, '/operations/nouvelle');
    await saisirRapide(utilisateur);
    await utilisateur.dblClick(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(async () => expect(await db.operations.count()).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 300));
    expect(await db.operations.count()).toBe(1);
  });

  it('deux soumissions dans la même tâche (avant tout rendu) ne créent qu’une seule opération', async () => {
    const utilisateur = userEvent.setup();
    rendreAvecRoutes(routes, '/operations/nouvelle');
    await saisirRapide(utilisateur);
    const bouton = screen.getByRole('button', { name: 'Enregistrer et saisir une autre' });
    bouton.click();
    bouton.click();
    await waitFor(async () => expect(await db.operations.count()).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 300));
    expect(await db.operations.count()).toBe(1);
  });
});
