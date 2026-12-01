/**
 * Revue K (défaut n° 5, D-19) : messages de l'écart depuis la clôture et de la confirmation
 * d'écriture antérieure.
 * - un paramètre modifié sans effet chiffré n'affiche pas d'encadré d'alerte (note discrète) ;
 * - paramètres ET écritures antérieures : les deux causes sont expliquées ;
 * - la confirmation distingue les journées figées (montants conservés, écart signalé) et les
 *   journées clôturées non figées (antérieures à D-19 : leurs montants seront recalculés).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { recapJournee } from '@/domaine/calculs/journee';
import { db, viderBase } from '@/donnees/db';
import { cloturerJournee } from '@/donnees/journees';
import { creerOperation } from '@/donnees/operations';
import { lireParametres, mettreAJourParametres } from '@/donnees/parametres';
import { AvertissementJoursClotures, useConfirmationEcritureAnterieure } from './ConfirmationAnterieure';
import { EcartDepuisCloture } from './EcartDepuisCloture';

const texte = (el: HTMLElement) => (el.textContent ?? '').replace(/[\u00a0\u202f]/g, ' ');

beforeEach(async () => {
  await viderBase();
});

async function recapDu(jour: string) {
  const journee = (await db.journees.get(jour))!;
  const recap = recapJournee(jour, await db.operations.toArray(), await db.depots.toArray(), journee, await lireParametres());
  return { recap, journee };
}

describe('EcartDepuisCloture (défaut n° 5)', () => {
  it('paramètre modifié sans effet chiffré : pas d’encadré d’alerte, une note discrète', async () => {
    await creerOperation({ dateHeure: '2026-11-21T09:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 5_000 });
    await cloturerJournee('2026-11-21');
    // Aucun envoi MoneyGram : changer son mode de frais ne change aucun montant.
    await mettreAJourParametres((p) => ({ fraisDansBalance: { ...p.fraisDansBalance, MG: 'frais' } }));
    const { recap, journee } = await recapDu('2026-11-21');
    render(<EcartDepuisCloture recap={recap} journee={journee} />);
    expect(screen.queryByRole('note', { name: 'Écart depuis la clôture' })).toBeNull();
    expect(screen.getByText(/paramètres de calcul ont été modifiés depuis la clôture, sans effet sur les montants/i)).toBeInTheDocument();
  });

  it('paramètres ET écriture antérieure : les deux causes sont expliquées', async () => {
    await creerOperation({ dateHeure: '2026-11-21T09:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 5_000, fraisCentimes: 300 });
    await cloturerJournee('2026-11-21');
    await creerOperation({ dateHeure: '2026-11-20T09:00:00.000Z', operateur: 'MG', type: 'ENVOI', montantCentimes: 1_000 });
    await mettreAJourParametres((p) => ({ fraisDansBalance: { ...p.fraisDansBalance, WU: 'frais' } }));
    const { recap, journee } = await recapDu('2026-11-21');
    render(<EcartDepuisCloture recap={recap} journee={journee} />);
    const note = screen.getByRole('note', { name: 'Écart depuis la clôture' });
    expect(texte(note)).toContain('+13,00 €');
    expect(texte(note)).toMatch(/opération ou un dépôt daté d’un jour antérieur/);
    expect(texte(note)).toMatch(/paramètres de calcul/);
    expect(texte(note)).toMatch(/deux raisons/);
  });

  it('écriture antérieure seule : une seule cause, sans parler des paramètres', async () => {
    await creerOperation({ dateHeure: '2026-11-21T09:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 5_000 });
    await cloturerJournee('2026-11-21');
    await creerOperation({ dateHeure: '2026-11-20T09:00:00.000Z', operateur: 'MG', type: 'ENVOI', montantCentimes: 1_000 });
    const { recap, journee } = await recapDu('2026-11-21');
    render(<EcartDepuisCloture recap={recap} journee={journee} />);
    const note = screen.getByRole('note', { name: 'Écart depuis la clôture' });
    expect(texte(note)).toMatch(/opération ou un dépôt daté d’un jour antérieur/);
    expect(texte(note)).not.toMatch(/paramètres de calcul/);
  });
});

function Banc({ jours }: { jours: string[] }) {
  const confirmation = useConfirmationEcritureAnterieure();
  const [reponse, setReponse] = useState<string>('');
  return (
    <>
      <button type="button" onClick={() => void confirmation.confirmer(jours).then((ok) => setReponse(ok ? 'oui' : 'non'))}>
        Écrire
      </button>
      <output>{reponse}</output>
      <AvertissementJoursClotures jours={jours} />
      {confirmation.dialogue}
    </>
  );
}

describe('confirmation d’écriture antérieure : journées figées et non figées (défaut n° 5)', () => {
  async function semer() {
    await creerOperation({ dateHeure: '2026-11-21T09:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 5_000 });
    await cloturerJournee('2026-11-21');
    // Journée clôturée avant D-19 (ou restaurée d'une ancienne sauvegarde) : aucun montant figé.
    await db.journees.put({
      jour: '2026-11-22',
      statut: 'cloturee',
      balancesConstatees: {},
      clotureeLe: '2026-11-22T20:00:00.000Z',
      clotureePar: 'Caisse',
      historique: [],
      modifieLe: '2026-11-22T20:00:00.000Z',
      version: 1,
    });
  }

  it('le dialogue distingue les montants conservés (figés) et les montants recalculés (non figés)', async () => {
    await semer();
    const utilisateur = userEvent.setup();
    render(<Banc jours={['2026-11-20']} />);
    await utilisateur.click(screen.getByRole('button', { name: 'Écrire' }));
    const dialogue = await screen.findByRole('dialog', { name: /antérieure à une clôture/i });
    const contenu = texte(dialogue);
    expect(contenu).toMatch(/21\/11\/2026/);
    expect(contenu).toMatch(/22\/11\/2026/);
    expect(within(dialogue).getByText(/montants figés.*conservés/i)).toHaveTextContent('21/11/2026');
    expect(within(dialogue).getByText(/sans montants figés.*recalculés/i)).toHaveTextContent('22/11/2026');
    await utilisateur.click(within(dialogue).getByRole('button', { name: 'Enregistrer quand même' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('oui'));
  });

  it('seulement des journées figées : pas de mention de recalcul', async () => {
    await creerOperation({ dateHeure: '2026-11-21T09:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 5_000 });
    await cloturerJournee('2026-11-21');
    const utilisateur = userEvent.setup();
    render(<Banc jours={['2026-11-20']} />);
    await utilisateur.click(screen.getByRole('button', { name: 'Écrire' }));
    const dialogue = await screen.findByRole('dialog', { name: /antérieure à une clôture/i });
    expect(texte(dialogue)).not.toMatch(/recalculés/);
    expect(texte(dialogue)).toMatch(/Écart depuis la clôture/);
  });

  it('l’avertissement des dialogues d’annulation fait la même distinction', async () => {
    await semer();
    render(<Banc jours={['2026-11-20']} />);
    const note = await screen.findByRole('note');
    await waitFor(() => expect(texte(note)).toMatch(/22\/11\/2026/));
    expect(texte(note)).toMatch(/recalculés/);
    expect(texte(note)).toMatch(/21\/11\/2026/);
  });
});
