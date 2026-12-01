import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FournisseurToasts } from '@/ui/Toasts';
import { InvitationMiseAJour } from './InvitationMiseAJour';

const sw = vi.hoisted(() => {
  const options: { onOfflineReady?: () => void } = {};
  return { miseAJourInitiale: false, options, updateServiceWorker: vi.fn((_recharger?: boolean) => Promise.resolve()) };
});

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: (options: { onOfflineReady?: () => void }) => {
    sw.options = options;
    const needRefresh = useState(sw.miseAJourInitiale);
    const offlineReady = useState(false);
    return { needRefresh, offlineReady, updateServiceWorker: sw.updateServiceWorker };
  },
}));

vi.mock('./demarrage', () => ({ lancerTachesDemarrage: vi.fn() }));

function monter() {
  return render(
    <FournisseurToasts>
      <InvitationMiseAJour />
    </FournisseurToasts>,
  );
}

beforeEach(() => {
  sw.miseAJourInitiale = false;
  sw.updateServiceWorker.mockClear();
});

describe('InvitationMiseAJour', () => {
  it('n’affiche rien sans nouvelle version', () => {
    monter();
    expect(screen.queryByText('Nouvelle version disponible')).not.toBeInTheDocument();
  });

  it('propose la mise à jour sans recharger d’office ; « Mettre à jour » active la nouvelle version', async () => {
    sw.miseAJourInitiale = true;
    const u = userEvent.setup();
    monter();
    expect(screen.getByText('Nouvelle version disponible')).toBeInTheDocument();
    expect(sw.updateServiceWorker).not.toHaveBeenCalled();
    await u.click(screen.getByRole('button', { name: 'Mettre à jour' }));
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
  });

  it('« Plus tard » masque l’invitation', async () => {
    sw.miseAJourInitiale = true;
    const u = userEvent.setup();
    monter();
    await u.click(screen.getByRole('button', { name: 'Plus tard' }));
    expect(screen.queryByText('Nouvelle version disponible')).not.toBeInTheDocument();
  });

  it('annonce que l’application est prête hors ligne au premier cache', () => {
    monter();
    act(() => sw.options.onOfflineReady?.());
    expect(screen.getByText('Application prête à fonctionner hors ligne.')).toBeInTheDocument();
  });
});
