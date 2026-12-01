import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, viderBase } from '@/donnees/db';
import { creerOperation, supprimerOperation } from '@/donnees/operations';
import { FournisseurToasts } from '@/ui/Toasts';
import PageCorbeille from './index';

beforeEach(async () => {
  await viderBase();
});

function rendre() {
  render(
    <FournisseurToasts>
      <MemoryRouter>
        <PageCorbeille />
      </MemoryRouter>
    </FournisseurToasts>,
  );
}

async function operationSupprimee() {
  const op = await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 9_900 });
  await supprimerOperation(op.id);
  return op;
}

describe('Corbeille', () => {
  it('indique qu’elle est vide', async () => {
    rendre();
    expect(await screen.findByText('La corbeille est vide')).toBeInTheDocument();
  });

  it('restaure une opération supprimée', async () => {
    const op = await operationSupprimee();
    const utilisateur = userEvent.setup();
    rendre();
    await utilisateur.click((await screen.findAllByRole('button', { name: /Restaurer l’opération/ }))[0]!);
    await waitFor(async () => expect((await db.operations.get(op.id))?.supprimeLe).toBeNull());
    expect(await screen.findByText('Opération restaurée')).toBeInTheDocument();
    expect(await screen.findByText('La corbeille est vide')).toBeInTheDocument();
  });

  it('exige une double confirmation avant la suppression définitive et garde l’audit', async () => {
    const op = await operationSupprimee();
    const utilisateur = userEvent.setup();
    rendre();
    await utilisateur.click((await screen.findAllByRole('button', { name: /Supprimer définitivement l’opération/ }))[0]!);

    let dialogue = await screen.findByRole('dialog');
    expect(within(dialogue).getByText(/journal d’audit/)).toBeInTheDocument();
    await utilisateur.click(within(dialogue).getByRole('button', { name: 'Continuer' }));
    expect(await db.operations.get(op.id)).toBeDefined();

    dialogue = await screen.findByRole('dialog', { name: 'Dernière confirmation' });
    await utilisateur.click(within(dialogue).getByRole('button', { name: 'Supprimer définitivement' }));
    await waitFor(async () => expect(await db.operations.get(op.id)).toBeUndefined());
    expect(await db.audit.where('entiteId').equals(op.id).count()).toBeGreaterThan(0);
  });

  it('vide la corbeille', async () => {
    await operationSupprimee();
    await operationSupprimee();
    const utilisateur = userEvent.setup();
    rendre();
    await utilisateur.click(await screen.findByRole('button', { name: 'Vider la corbeille' }));
    await utilisateur.click(await screen.findByRole('button', { name: 'Continuer' }));
    await utilisateur.click(await screen.findByRole('button', { name: 'Supprimer définitivement' }));
    await waitFor(async () => expect(await db.operations.count()).toBe(0));
  });
});
