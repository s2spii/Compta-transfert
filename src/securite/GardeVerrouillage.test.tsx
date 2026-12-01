import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, viderBase } from '@/donnees/db';
import { lireParametres, mettreAJourParametres } from '@/donnees/parametres';
import { FournisseurToasts } from '@/ui/Toasts';
import { BoutonVerrouiller } from './BoutonVerrouiller';
import { CANAL_VERROUILLAGE, GardeVerrouillage } from './GardeVerrouillage';
import { activerPin } from './verrouillage';

const PIN = '2468';

function Application() {
  return (
    <main>
      <h1>Tableau de bord</h1>
      <BoutonVerrouiller />
    </main>
  );
}

function monter() {
  return render(
    <FournisseurToasts>
      <GardeVerrouillage>
        <Application />
      </GardeVerrouillage>
    </FournisseurToasts>,
  );
}

async function ecranVerrouillage() {
  return screen.findByRole('dialog', { name: /application verrouillée/i });
}

beforeEach(async () => {
  await viderBase();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('sans code PIN', () => {
  it('affiche directement l’application et masque le bouton de verrouillage', async () => {
    monter();
    expect(await screen.findByRole('heading', { name: 'Tableau de bord' })).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /verrouiller/i })).not.toBeInTheDocument();
  });
});

describe('avec code PIN', () => {
  beforeEach(async () => {
    await activerPin(PIN);
  });

  it('verrouille au démarrage sans rien afficher de l’application', async () => {
    monter();
    await ecranVerrouillage();
    expect(screen.queryByRole('heading', { name: 'Tableau de bord' })).not.toBeInTheDocument();
  });

  it('se déverrouille avec le pavé numérique et trace la réussite', async () => {
    const u = userEvent.setup();
    monter();
    await ecranVerrouillage();
    for (const chiffre of PIN) await u.click(screen.getByRole('button', { name: chiffre }));
    await u.click(screen.getByRole('button', { name: 'Déverrouiller' }));
    expect(await screen.findByRole('heading', { name: 'Tableau de bord' })).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect((await db.audit.toArray()).at(-1)?.resume).toBe('Déverrouillage réussi');
  });

  it('se déverrouille au clavier (saisie + Entrée)', async () => {
    const u = userEvent.setup();
    monter();
    await ecranVerrouillage();
    await u.type(screen.getByLabelText('Code PIN'), `${PIN}{Enter}`);
    expect(await screen.findByRole('heading', { name: 'Tableau de bord' })).toBeVisible();
  });

  it('annonce un code incorrect et le nombre d’essais restants', async () => {
    const u = userEvent.setup();
    monter();
    await ecranVerrouillage();
    await u.type(screen.getByLabelText('Code PIN'), '0000{Enter}');
    expect(await screen.findByText(/code incorrect.*4 essais/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Code PIN')).toHaveValue('');
  });

  it('efface le dernier chiffre', async () => {
    const u = userEvent.setup();
    monter();
    await ecranVerrouillage();
    await u.click(screen.getByRole('button', { name: '1' }));
    await u.click(screen.getByRole('button', { name: '2' }));
    await u.click(screen.getByRole('button', { name: /effacer le dernier chiffre/i }));
    expect(screen.getByLabelText('Code PIN')).toHaveValue('1');
  });

  it('bloque la saisie pendant une temporisation (persistée)', async () => {
    const { verrouillage } = await lireParametres();
    await mettreAJourParametres({
      verrouillage: { ...verrouillage, tentativesEchouees: 5, bloqueJusquA: new Date(Date.now() + 60_000).toISOString() },
    });
    monter();
    await ecranVerrouillage();
    expect(await screen.findByText(/nouvel essai possible dans/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Code PIN')).toBeDisabled();
    expect(screen.getByRole('button', { name: '5' })).toBeDisabled();
  });

  it('« Verrouiller maintenant » verrouille l’application', async () => {
    const u = userEvent.setup();
    monter();
    await ecranVerrouillage();
    await u.type(screen.getByLabelText('Code PIN'), `${PIN}{Enter}`);
    await u.click(await screen.findByRole('button', { name: /verrouiller maintenant/i }));
    await ecranVerrouillage();
    expect(screen.queryByRole('heading', { name: 'Tableau de bord' })).not.toBeInTheDocument();
  });

  it('un verrouillage dans un autre onglet verrouille aussi celui-ci (revue #16)', async () => {
    const u = userEvent.setup();
    monter();
    await ecranVerrouillage();
    await u.type(screen.getByLabelText('Code PIN'), `${PIN}{Enter}`);
    expect(await screen.findByRole('heading', { name: 'Tableau de bord' })).toBeVisible();
    // « Verrouiller maintenant » dans un autre onglet de la même application.
    const autreOnglet = new BroadcastChannel(CANAL_VERROUILLAGE);
    autreOnglet.postMessage({ type: 'verrouiller' });
    autreOnglet.close();
    await ecranVerrouillage();
    expect(screen.queryByRole('heading', { name: 'Tableau de bord' })).not.toBeInTheDocument();
  });

  it('« Verrouiller maintenant » prévient les autres onglets (revue #16)', async () => {
    const u = userEvent.setup();
    const recus: unknown[] = [];
    const autreOnglet = new BroadcastChannel(CANAL_VERROUILLAGE);
    autreOnglet.onmessage = (e: MessageEvent) => recus.push(e.data);
    try {
      monter();
      await ecranVerrouillage();
      await u.type(screen.getByLabelText('Code PIN'), `${PIN}{Enter}`);
      await u.click(await screen.findByRole('button', { name: /verrouiller maintenant/i }));
      await waitFor(() => expect(recus).toContainEqual({ type: 'verrouiller' }));
    } finally {
      autreOnglet.close();
    }
  });

  it('verrouille quand l’onglet revient après le délai d’inactivité', async () => {
    const u = userEvent.setup();
    monter();
    await ecranVerrouillage();
    await u.type(screen.getByLabelText('Code PIN'), `${PIN}{Enter}`);
    await screen.findByRole('heading', { name: 'Tableau de bord' });

    const debut = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(debut + 11 * 60_000);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(screen.getByRole('dialog', { name: /application verrouillée/i })).toBeInTheDocument());
  });

  it('ne verrouille pas si l’utilisateur est actif', async () => {
    const u = userEvent.setup();
    monter();
    await ecranVerrouillage();
    await u.type(screen.getByLabelText('Code PIN'), `${PIN}{Enter}`);
    await screen.findByRole('heading', { name: 'Tableau de bord' });
    const debut = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(debut + 9 * 60_000);
    act(() => {
      window.dispatchEvent(new Event('pointerdown'));
    });
    vi.setSystemTime(debut + 15 * 60_000);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
