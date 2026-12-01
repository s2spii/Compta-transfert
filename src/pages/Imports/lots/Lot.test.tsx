/**
 * Revue K (défaut n° 3, D-19) : annuler un import VALIDÉ retire des opérations qui comptaient ;
 * si elles sont datées d'avant une journée clôturée, la confirmation doit le dire.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ImportLot } from '@/domaine/types';
import { viderBase } from '@/donnees/db';
import { creerOperationsEnLot, obtenirLot, validerLot } from '@/donnees/importLots';
import { cloturerJournee } from '@/donnees/journees';
import { creerOperation } from '@/donnees/operations';
import { FournisseurToasts } from '@/ui/Toasts';
import { ActionsLot } from './Lot';

function afficher(lot: ImportLot) {
  const routeur = createMemoryRouter([{ path: '*', element: <ActionsLot lot={lot} /> }], { initialEntries: ['/imports'] });
  return render(
    <FournisseurToasts>
      <RouterProvider router={routeur} />
    </FournisseurToasts>,
  );
}

async function lotDu(jour: string): Promise<ImportLot> {
  const { lot } = await creerOperationsEnLot(
    {
      nomFichier: 'releve.csv',
      tailleOctets: 120,
      empreinteFichier: 'a'.repeat(64),
      profilId: null,
      rapport: { total: 1, importees: 1, ignorees: 0, erreurs: 0, doublons: 0, lignes: [] },
    },
    [{ dateHeure: `${jour}T10:00:00.000Z`, operateur: 'RIA', type: 'ENVOI', montantCentimes: 7_000, ligneImport: 2 }],
  );
  return lot;
}

beforeEach(async () => {
  await viderBase();
});

describe('annulation d’un lot d’import (défaut n° 3, D-19)', () => {
  it('lot validé daté d’avant une clôture : la confirmation nomme les journées clôturées suivantes', async () => {
    const lot = await lotDu('2026-11-20');
    await validerLot(lot.id);
    await creerOperation({ dateHeure: '2026-11-21T09:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 5_000 });
    await cloturerJournee('2026-11-21');

    afficher((await obtenirLot(lot.id))!);
    await userEvent.click(screen.getByRole('button', { name: 'Annuler l’import' }));
    const dialogue = await screen.findByRole('dialog', { name: 'Annuler tout cet import ?' });
    expect(await within(dialogue).findByRole('note')).toHaveTextContent(/journée clôturée suivante : 21\/11\/2026/);
  });

  it('lot en brouillon (aucune opération comptée) : pas d’avertissement', async () => {
    const lot = await lotDu('2026-11-20');
    await creerOperation({ dateHeure: '2026-11-21T09:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 5_000 });
    await cloturerJournee('2026-11-21');

    afficher(lot);
    await userEvent.click(screen.getByRole('button', { name: 'Annuler l’import' }));
    const dialogue = await screen.findByRole('dialog', { name: 'Annuler tout cet import ?' });
    await new Promise((r) => setTimeout(r, 100));
    expect(within(dialogue).queryByRole('note')).toBeNull();
  });
});
