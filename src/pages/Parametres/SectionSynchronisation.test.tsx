import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { viderBase } from '@/donnees/db';
import { ErreurApi, definirClientApi, type ClientApi } from '@/donnees/synchro/client';
import type * as Compte from '@/donnees/synchro/compte';
import type * as Planificateur from '@/donnees/synchro/planificateur';
import { modifierEtatSynchro, oublierSynchroLocale } from '@/donnees/synchro/etat';
import { FournisseurToasts } from '@/ui/Toasts';
import { SectionSynchronisation, texteStatut } from './SectionSynchronisation';

// Les dérivations de clés (600 000 itérations) sont trop lentes pour un test de composant.
const compte = vi.hoisted(() => ({
  creerCompteSynchro: vi.fn(),
  connecterAppareil: vi.fn(),
  choisirRaccordement: vi.fn(),
  deconnecterAppareil: vi.fn(),
  changerMotDePasseSynchro: vi.fn(),
  reinitialiserMotDePasse: vi.fn(),
  remettreCompteAZero: vi.fn(),
  aDesDonneesMetier: vi.fn(),
  contientDemo: vi.fn(),
}));
vi.mock('@/donnees/synchro/compte', async (importOriginal) => ({
  ...compte,
  MESSAGE_DEMO_CREATION: (await importOriginal<typeof Compte>()).MESSAGE_DEMO_CREATION,
}));

const planif = vi.hoisted(() => ({ demanderSynchro: vi.fn() }));
vi.mock('@/donnees/synchro/planificateur', async (importOriginal) => ({
  ...(await importOriginal<typeof Planificateur>()),
  demanderSynchro: planif.demanderSynchro,
}));

const MOT_DE_PASSE = 'une phrase de passe solide 2026';

function monter() {
  const routeur = createMemoryRouter([{ path: '/', Component: SectionSynchronisation }], { initialEntries: ['/'] });
  return render(
    <FournisseurToasts>
      <RouterProvider router={routeur} />
    </FournisseurToasts>,
  );
}

const clientStub = {
  appareils: vi.fn(),
  revoquerAppareil: vi.fn(),
  espace: vi.fn(),
} as unknown as ClientApi;

async function activer(modifs: Parameters<typeof modifierEtatSynchro>[0] = {}) {
  await modifierEtatSynchro({ actif: true, raccordement: 'fait', appareilId: 'a1', ...modifs });
}

beforeEach(async () => {
  vi.clearAllMocks();
  await viderBase();
  await oublierSynchroLocale();
  definirClientApi(clientStub);
  vi.mocked(clientStub.appareils).mockResolvedValue([
    { id: 'a1', nom: 'Caisse 1', creeLe: '2026-01-01T10:00:00Z', vuLe: '2026-12-01T10:00:00Z', courant: true },
    { id: 'a2', nom: 'Portable', creeLe: '2026-01-02T10:00:00Z', vuLe: '2026-11-30T10:00:00Z', courant: false },
  ]);
  vi.mocked(clientStub.espace).mockResolvedValue({ octets: 450 * 1024 * 1024, quotaOctets: 512 * 1024 * 1024 });
  vi.mocked(clientStub.revoquerAppareil).mockResolvedValue(undefined);
  compte.contientDemo.mockResolvedValue(false);
});

describe('Paramètres › Synchronisation', () => {
  it('affiche l’état désactivé et propose de créer ou connecter', async () => {
    monter();
    expect(await screen.findByText('Synchronisation désactivée : les données restent sur cet appareil.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Créer le compte de synchronisation' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connecter cet appareil' })).toBeInTheDocument();
  });

  it('création : le code de secours s’affiche et « Fermer » reste désactivé tant que la case n’est pas cochée', async () => {
    const u = userEvent.setup();
    compte.creerCompteSynchro.mockResolvedValue({ codeSecours: 'ABCD-EFGH-JKMN-PQRS-TVWX' });
    monter();
    await u.click(await screen.findByRole('button', { name: 'Créer le compte de synchronisation' }));
    const dialogue = await screen.findByRole('dialog', { name: 'Créer le compte de synchronisation' });
    await u.type(within(dialogue).getByLabelText('Code d’inscription'), 'code-test');
    await u.type(within(dialogue).getByLabelText('Mot de passe'), MOT_DE_PASSE);
    await u.type(within(dialogue).getByLabelText('Confirmer le mot de passe'), MOT_DE_PASSE);
    await u.click(within(dialogue).getByRole('button', { name: 'Créer le compte' }));

    expect(await within(dialogue).findByText('ABCD-EFGH-JKMN-PQRS-TVWX')).toBeInTheDocument();
    expect(within(dialogue).getByText(/Il ne sera plus jamais affiché/)).toBeInTheDocument();
    const fermer = within(dialogue).getByRole('button', { name: 'Fermer' });
    expect(fermer).toBeDisabled();
    await u.click(within(dialogue).getByLabelText('J’ai noté mon code de secours'));
    expect(fermer).toBeEnabled();
    await u.click(fermer);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByText('ABCD-EFGH-JKMN-PQRS-TVWX')).not.toBeInTheDocument();
    expect(compte.creerCompteSynchro).toHaveBeenCalledWith(expect.objectContaining({ codeInscription: 'code-test', motDePasse: MOT_DE_PASSE }));
  });

  async function remplirCreation(u: ReturnType<typeof userEvent.setup>) {
    await u.click(await screen.findByRole('button', { name: 'Créer le compte de synchronisation' }));
    const dialogue = await screen.findByRole('dialog', { name: 'Créer le compte de synchronisation' });
    await u.type(within(dialogue).getByLabelText('Code d’inscription'), 'code-test');
    await u.type(within(dialogue).getByLabelText('Mot de passe'), MOT_DE_PASSE);
    await u.type(within(dialogue).getByLabelText('Confirmer le mot de passe'), MOT_DE_PASSE);
    return dialogue;
  }
  const annuler = (dialogue: HTMLElement) => fireEvent(dialogue, new Event('cancel', { cancelable: true }));

  it('création : Échap ne ferme pas le dialogue tant que le code de secours est affiché', async () => {
    const u = userEvent.setup();
    compte.creerCompteSynchro.mockResolvedValue({ codeSecours: 'ABCD-EFGH-JKMN-PQRS-TVWX' });
    monter();
    const dialogue = await remplirCreation(u);
    await u.click(within(dialogue).getByRole('button', { name: 'Créer le compte' }));
    expect(await within(dialogue).findByText('ABCD-EFGH-JKMN-PQRS-TVWX')).toBeInTheDocument();
    annuler(dialogue);
    await u.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(within(dialogue).getByText('ABCD-EFGH-JKMN-PQRS-TVWX')).toBeInTheDocument();
  });

  it('création : Échap pendant la requête ne ferme pas le dialogue et le code s’affiche ensuite', async () => {
    const u = userEvent.setup();
    let terminer: (v: { codeSecours: string }) => void = () => undefined;
    compte.creerCompteSynchro.mockImplementation(() => new Promise((r) => (terminer = r)));
    monter();
    const dialogue = await remplirCreation(u);
    await u.click(within(dialogue).getByRole('button', { name: 'Créer le compte' }));
    await waitFor(() => expect(compte.creerCompteSynchro).toHaveBeenCalled());
    annuler(dialogue);
    await u.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    terminer({ codeSecours: 'ZZZZ-EFGH-JKMN-PQRS-TVWX' });
    expect(await within(dialogue).findByText('ZZZZ-EFGH-JKMN-PQRS-TVWX')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('création : refusée tant que l’appareil contient les données de démonstration', async () => {
    const u = userEvent.setup();
    compte.contientDemo.mockResolvedValue(true);
    monter();
    const dialogue = await remplirCreation(u);
    expect(
      await within(dialogue).findByText(
        'Cet appareil contient des données de démonstration : retirez-les d’abord (Paramètres › Démonstration) avant de créer le compte.',
      ),
    ).toBeInTheDocument();
    const creer = within(dialogue).getByRole('button', { name: 'Créer le compte' });
    expect(creer).toBeDisabled();
    await u.click(creer);
    expect(compte.creerCompteSynchro).not.toHaveBeenCalled();
  });

  it('création : sans démonstration, aucun avertissement et bouton actif', async () => {
    const u = userEvent.setup();
    monter();
    const dialogue = await remplirCreation(u);
    await waitFor(() => expect(within(dialogue).getByRole('button', { name: 'Créer le compte' })).toBeEnabled());
    expect(within(dialogue).queryByText(/données de démonstration/)).not.toBeInTheDocument();
  });

  it('texte d’état : au-delà du plafond, « plus de 1 000 modifications »', () => {
    const vue = { statut: 'en_attente', derniereSynchroLe: null, erreur: null, ignores: 0, recus: 0 } as const;
    expect(texteStatut({ ...vue, enAttente: 1 })).toBe('1 modification en attente d’envoi.');
    expect(texteStatut({ ...vue, enAttente: 1000 })).toBe('1000 modifications en attente d’envoi.');
    expect(texteStatut({ ...vue, enAttente: 1001 })).toMatch(/^Plus de 1\s000 modifications en attente d’envoi\.$/u);
  });

  it('création : refuse un mot de passe trop court ou différent sans appeler le compte', async () => {
    const u = userEvent.setup();
    monter();
    await u.click(await screen.findByRole('button', { name: 'Créer le compte de synchronisation' }));
    const dialogue = await screen.findByRole('dialog');
    await u.type(within(dialogue).getByLabelText('Code d’inscription'), 'code');
    await u.type(within(dialogue).getByLabelText('Mot de passe'), 'court');
    await u.type(within(dialogue).getByLabelText('Confirmer le mot de passe'), 'court');
    await u.click(within(dialogue).getByRole('button', { name: 'Créer le compte' }));
    expect(await within(dialogue).findByRole('alert')).toHaveTextContent('au moins 12 caractères');
    expect(compte.creerCompteSynchro).not.toHaveBeenCalled();
  });

  it('connexion sur une base non vide : le raccordement s’ouvre ; « Fusionner » est désactivé si la démo est présente', async () => {
    const u = userEvent.setup();
    compte.connecterAppareil.mockImplementation(async () => {
      await modifierEtatSynchro({ actif: true, raccordement: 'premier' });
      return { raccordementRequis: true };
    });
    compte.contientDemo.mockResolvedValue(true);
    monter();
    await u.click(await screen.findByRole('button', { name: 'Connecter cet appareil' }));
    const dialogue = await screen.findByRole('dialog', { name: 'Connecter cet appareil' });
    await u.type(within(dialogue).getByLabelText('Mot de passe de synchronisation'), MOT_DE_PASSE);
    await u.click(within(dialogue).getByRole('button', { name: 'Connecter' }));

    const raccordement = await screen.findByRole('dialog', { name: 'Raccorder cet appareil' });
    expect(within(raccordement).getByText('Cet appareil contient déjà des données.')).toBeInTheDocument();
    expect(await within(raccordement).findByText(/données de démonstration/)).toBeInTheDocument();
    expect(within(raccordement).getByRole('button', { name: 'Fusionner avec le compte' })).toBeDisabled();
    expect(within(raccordement).getByRole('button', { name: 'Remplacer par les données du compte' })).toBeEnabled();
  });

  it('raccordement : « Fusionner » appelle choisirRaccordement', async () => {
    const u = userEvent.setup();
    await activer({ raccordement: 'premier' });
    compte.choisirRaccordement.mockResolvedValue(undefined);
    monter();
    expect(await screen.findByText('Choisissez comment raccorder cet appareil.')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Choisir le raccordement' }));
    const dialogue = await screen.findByRole('dialog', { name: 'Raccorder cet appareil' });
    const fusion = within(dialogue).getByRole('button', { name: 'Fusionner avec le compte' });
    await waitFor(() => expect(fusion).toBeEnabled());
    await u.click(fusion);
    await waitFor(() => expect(compte.choisirRaccordement).toHaveBeenCalledWith('fusionner'));
  });

  it('raccordement après une restauration ailleurs : message dédié', async () => {
    const u = userEvent.setup();
    await activer({ raccordement: 'generation' });
    monter();
    await u.click(await screen.findByRole('button', { name: 'Choisir le raccordement' }));
    expect(await screen.findByText('Vos données ont été restaurées depuis un autre appareil.')).toBeInTheDocument();
  });

  it('statut reconnexion : texte exact et bouton « Connecter cet appareil »', async () => {
    await activer({ derniereErreur: 'non_connecte' });
    monter();
    expect(await screen.findByText('Reconnectez cet appareil : la session a expiré ou a été révoquée.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connecter cet appareil' })).toBeInTheDocument();
  });

  it('erreur « donnée distante invalide » : message dédié', async () => {
    await activer({ derniereErreur: 'donnee_distante_invalide' });
    monter();
    expect(await screen.findByText(/une donnée envoyée par un autre appareil n’est pas lisible sur celui-ci/)).toBeInTheDocument();
  });

  it('connexion : mot de passe incorrect et temporisation en français', async () => {
    const u = userEvent.setup();
    compte.connecterAppareil.mockRejectedValueOnce(new ErreurApi(401, 'identifiants_invalides', 'x'));
    compte.connecterAppareil.mockRejectedValueOnce(new ErreurApi(429, 'temporise', 'x', 90_000));
    monter();
    await u.click(await screen.findByRole('button', { name: 'Connecter cet appareil' }));
    const dialogue = await screen.findByRole('dialog');
    await u.type(within(dialogue).getByLabelText('Mot de passe de synchronisation'), 'mauvais');
    await u.click(within(dialogue).getByRole('button', { name: 'Connecter' }));
    expect(await within(dialogue).findByRole('alert')).toHaveTextContent('Mot de passe incorrect.');
    await u.click(within(dialogue).getByRole('button', { name: 'Connecter' }));
    await waitFor(() => expect(within(dialogue).getByRole('alert')).toHaveTextContent('Trop d’essais : réessayez dans 2 minutes.'));
  });

  it('un double clic sur « Synchroniser maintenant » ne lance qu’un cycle', async () => {
    const u = userEvent.setup();
    await activer({ derniereSynchroLe: '2026-12-01T10:00:00Z' });
    let terminer: (v: null) => void = () => undefined;
    planif.demanderSynchro.mockImplementation(() => new Promise((r) => (terminer = r)));
    monter();
    const bouton = await screen.findByRole('button', { name: 'Synchroniser maintenant' });
    await u.dblClick(bouton);
    expect(planif.demanderSynchro).toHaveBeenCalledTimes(1);
    terminer(null);
  });

  it('liste les appareils, espace utilisé avec alerte au-delà de 80 %, et révoque après confirmation', async () => {
    const u = userEvent.setup();
    await activer({ derniereSynchroLe: '2026-12-01T10:00:00Z' });
    monter();
    expect(await screen.findByText('(cet appareil)')).toBeInTheDocument();
    expect(screen.getByText('Portable')).toBeInTheDocument();
    expect(await screen.findByText(/Espace utilisé/)).toHaveTextContent('450 Mo sur 512 Mo');
    expect(screen.getByText('Espace bientôt saturé')).toBeInTheDocument();
    // Pas de « Révoquer » pour l'appareil courant.
    expect(screen.getAllByRole('button', { name: /Révoquer/ })).toHaveLength(1);
    await u.click(screen.getByRole('button', { name: 'Révoquer Portable' }));
    const confirmation = await screen.findByRole('dialog', { name: 'Révoquer cet appareil ?' });
    await u.click(within(confirmation).getByRole('button', { name: 'Révoquer' }));
    await waitFor(() => expect(clientStub.revoquerAppareil).toHaveBeenCalledWith('a2'));
  });
});
