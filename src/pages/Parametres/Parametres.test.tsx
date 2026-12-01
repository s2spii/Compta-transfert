import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, viderBase } from '@/donnees/db';
import { lireParametres } from '@/donnees/parametres';
import { creerOperation } from '@/donnees/operations';
import { FournisseurToasts } from '@/ui/Toasts';
import PageParametres from './index';

function monter() {
  const routeur = createMemoryRouter([{ path: '/parametres', Component: PageParametres }], { initialEntries: ['/parametres'] });
  return render(
    <FournisseurToasts>
      <RouterProvider router={routeur} />
    </FournisseurToasts>,
  );
}

const normaliser = (s: string | null) => (s ?? '').replace(/[\u202f\u00a0]/g, ' ');

async function section(nom: RegExp | string) {
  return screen.findByRole('region', { name: nom });
}

beforeEach(async () => {
  await viderBase();
});

describe('Paramètres › Général', () => {
  it('enregistre le nom du poste (audit) et confirme', async () => {
    const u = userEvent.setup();
    monter();
    const general = await section('Général');
    const champ = within(general).getByLabelText(/nom du poste/i);
    expect(within(general).getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
    await u.clear(champ);
    await u.type(champ, 'Caisse comptoir');
    await u.click(within(general).getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Paramètres enregistrés')).toBeInTheDocument();
    expect((await lireParametres()).nomPoste).toBe('Caisse comptoir');
    expect((await db.audit.toArray()).at(-1)).toMatchObject({ action: 'parametres' });
    await waitFor(() => expect(within(general).getByRole('button', { name: 'Enregistrer' })).toBeDisabled());
  });

  it('refuse un nom de poste vide avec un message sous le champ', async () => {
    const u = userEvent.setup();
    monter();
    const general = await section('Général');
    await u.clear(within(general).getByLabelText(/nom du poste/i));
    await u.click(within(general).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(general).findByText(/nom du poste est obligatoire/i)).toBeInTheDocument();
    expect((await lireParametres()).nomPoste).toBe('Caisse 1');
  });
});

describe('Paramètres › Règles de calcul', () => {
  it('montre l’effet chiffré des frais et l’enregistre', async () => {
    const u = userEvent.setup();
    monter();
    const calcul = await section('Règles de calcul');
    const exemple = () => normaliser(within(calcul).getByText(/exemple avec ces réglages/i).parentElement!.textContent);
    expect(exemple()).toContain('+200,00 €');
    await u.selectOptions(within(calcul).getByLabelText('Western Union'), 'frais');
    expect(exemple()).toContain('+208,00 €');
    await u.selectOptions(within(calcul).getByLabelText('MoneyGram'), 'frais_moins_commission');
    expect(exemple()).toContain('+205,00 €');
    await u.click(within(calcul).getByRole('radio', { name: /suivis à part/i }));
    expect(exemple()).toMatch(/balance WU ne change pas/);
    await u.click(within(calcul).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(async () =>
      expect(await lireParametres()).toMatchObject({
        depotsReduisentBalance: false,
        fraisDansBalance: { WU: 'frais', RIA: 'aucun', MG: 'frais_moins_commission' },
      }),
    );
  });
});

describe('Paramètres › Alertes', () => {
  it('valide la fenêtre de doublon et enregistre les seuils', async () => {
    const u = userEvent.setup();
    monter();
    const alertes = await section('Alertes');
    const fenetre = within(alertes).getByLabelText(/fenêtre de doublon/i);
    await u.clear(fenetre);
    await u.type(fenetre, '5000');
    await u.click(within(alertes).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(alertes).findByText(/entre 0 et 1440/)).toBeInTheDocument();
    await u.clear(fenetre);
    await u.type(fenetre, '15');
    await u.click(within(alertes).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(async () => expect((await lireParametres()).fenetreDoublonMinutes).toBe(15));
  });
});

describe('Paramètres › Sécurité', () => {
  it('active le verrouillage avec un PIN confirmé, puis exige l’ancien PIN pour le désactiver', async () => {
    const u = userEvent.setup();
    monter();
    const securite = await section('Sécurité');
    await u.click(within(securite).getByRole('button', { name: 'Activer le verrouillage' }));
    const dialogue = await screen.findByRole('dialog', { name: 'Activer le verrouillage' });
    await u.type(within(dialogue).getByLabelText('Code PIN'), '2468');
    await u.type(within(dialogue).getByLabelText('Confirmer le code'), '2469');
    await u.click(within(dialogue).getByRole('button', { name: 'Activer' }));
    expect(await within(dialogue).findByText(/pas identiques/)).toBeInTheDocument();
    await u.clear(within(dialogue).getByLabelText('Confirmer le code'));
    await u.type(within(dialogue).getByLabelText('Confirmer le code'), '2468');
    await u.click(within(dialogue).getByRole('button', { name: 'Activer' }));
    expect(await screen.findByText('Verrouillage activé')).toBeInTheDocument();
    expect((await lireParametres()).verrouillage.actif).toBe(true);
    expect(await within(securite).findByText('Activé')).toBeInTheDocument();

    await u.click(within(securite).getByRole('button', { name: 'Désactiver le verrouillage' }));
    const desactivation = await screen.findByRole('dialog', { name: 'Désactiver le verrouillage' });
    await u.type(within(desactivation).getByLabelText('Code actuel'), '1111');
    await u.click(within(desactivation).getByRole('button', { name: 'Désactiver' }));
    expect(await within(desactivation).findByText(/code actuel incorrect/i)).toBeInTheDocument();
    expect((await lireParametres()).verrouillage.actif).toBe(true);
    await u.type(within(desactivation).getByLabelText('Code actuel'), '2468');
    await u.click(within(desactivation).getByRole('button', { name: 'Désactiver' }));
    await waitFor(async () => expect((await lireParametres()).verrouillage).toMatchObject({ actif: false, pin: null }));
  });
});

describe('Paramètres › Sauvegarde et démonstration', () => {
  it('indique qu’aucune sauvegarde n’a été faite et propose la démo sur base vide', async () => {
    monter();
    const sauvegarde = await section('Sauvegarde');
    expect(within(sauvegarde).getByText(/aucune sauvegarde n’a encore été exportée/i)).toBeInTheDocument();
    const demo = await section('Données de démonstration');
    expect(await within(demo).findByRole('button', { name: /charger les données de démonstration/i })).toBeInTheDocument();
  });

  it('masque la démo quand des opérations existent', async () => {
    await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 1000 });
    monter();
    const demo = await section('Données de démonstration');
    expect(await within(demo).findByText(/indisponible/i)).toBeInTheDocument();
  });

  it('refuse un fichier de restauration invalide sans rien modifier', async () => {
    const u = userEvent.setup();
    await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 1000 });
    const { container } = monter();
    await section('Sauvegarde');
    const champ = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    await u.upload(champ, new File(['{"bonjour":1}'], 'autre.json', { type: 'application/json' }));
    const dialogue = await screen.findByRole('dialog', { name: 'Fichier refusé' });
    expect(within(dialogue).getByText(/n’est pas une sauvegarde/i)).toBeInTheDocument();
    expect(await db.operations.count()).toBe(1);
  });
});
