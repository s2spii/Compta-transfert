import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StatutSynchro, VueSynchro } from '@/donnees/synchro/hooks';
import { IndicateurSynchro } from './IndicateurSynchro';

const etat = vi.hoisted((): { statut: StatutSynchro } => ({ statut: 'desactivee' }));
vi.mock('@/donnees/synchro/hooks', () => ({
  useSynchro: (): VueSynchro => ({ statut: etat.statut, enAttente: 0, derniereSynchroLe: null, erreur: null, ignores: 0, recus: 0 }),
}));

function monter() {
  return render(
    <MemoryRouter>
      <IndicateurSynchro />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  etat.statut = 'desactivee';
});

describe('IndicateurSynchro', () => {
  it('est absent quand la synchronisation est désactivée', () => {
    monter();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it.each<[StatutSynchro, string]>([
    ['a_jour', 'Synchronisé'],
    ['en_attente', 'Modifications en attente'],
    ['hors_ligne', 'Modifications en attente'],
    ['en_cours', 'Synchronisation en cours'],
    ['reconnexion', 'Action requise : synchronisation'],
    ['raccordement', 'Action requise : synchronisation'],
    ['erreur', 'Erreur de synchronisation'],
  ])('statut %s : texte accessible « %s » et lien vers les paramètres', (statut, texte) => {
    etat.statut = statut;
    monter();
    const lien = screen.getByRole('link', { name: texte });
    expect(lien).toHaveAttribute('href', '/parametres#synchronisation');
    expect(screen.getByRole('status')).toContainElement(lien);
  });
});
