import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { recapJournee } from '@/domaine/calculs/journee';
import { formaterMontant } from '@/domaine/montants';
import { viderBase } from '@/donnees/db';
import { creerDepot } from '@/donnees/depots';
import { ErreurJourneeCloturee } from '@/donnees/erreurs';
import { obtenirJournee } from '@/donnees/journees';
import { creerOperation, listerToutesOperations } from '@/donnees/operations';
import { lireParametres } from '@/donnees/parametres';
import { listerTousDepots } from '@/donnees/depots';
import { FournisseurToasts } from '@/ui/Toasts';
import { evaluerEcart } from './ecart';
import PageJournee from './index';

const JOUR = '2026-11-20';
const HEURE = (h: string) => `${JOUR}T${h}:00.000Z`;

function afficher(jour = JOUR) {
  return render(
    <MemoryRouter initialEntries={[`/journee/${jour}`]}>
      <FournisseurToasts>
        <Routes>
          <Route path="/journee/:jour" element={<PageJournee />} />
        </Routes>
      </FournisseurToasts>
    </MemoryRouter>,
  );
}

async function semer() {
  await creerOperation({ dateHeure: HEURE('09:00'), operateur: 'WU', type: 'ENVOI', montantCentimes: 10_000 });
  await creerOperation({ dateHeure: HEURE('10:00'), operateur: 'WU', type: 'RECEPTION', montantCentimes: 3_000 });
  await creerOperation({ dateHeure: HEURE('11:00'), operateur: 'MG', type: 'ENVOI', montantCentimes: 5_000 });
  await creerOperation({ dateHeure: HEURE('12:00'), operateur: 'RIA', type: 'ENVOI', montantCentimes: 2_000, statut: 'brouillon' });
  await creerDepot({ dateHeure: HEURE('15:00'), montantCentimes: 2_000, repartition: [{ operateur: 'WU', montantCentimes: 2_000 }] });
}

const texte = (el: HTMLElement) => el.textContent ?? '';

beforeEach(async () => {
  await viderBase();
});

describe('Page Journée', () => {
  it('affiche un récapitulatif cohérent avec le domaine', async () => {
    await semer();
    afficher();
    const wu = await screen.findByLabelText('Récapitulatif Western Union');
    const attendu = recapJournee(JOUR, await listerToutesOperations(), await listerTousDepots(), undefined, await lireParametres());

    expect(attendu.parOperateur.WU.clotureCalculeeCentimes).toBe(5_000); // 100 € − 30 € − 20 €
    expect(texte(wu)).toContain(formaterMontant(attendu.parOperateur.WU.clotureCalculeeCentimes));
    expect(texte(wu)).toContain('1 envoi');
    expect(texte(wu)).toContain('1 réception');
    expect(texte(wu)).toContain('1 dépôt');
    const total = screen.getByLabelText('Récapitulatif global');
    expect(texte(total)).toContain(formaterMontant(attendu.global.clotureCalculeeCentimes));
    // Les opérations du jour sont listées (brouillon compris) avec liens vers le détail.
    expect(screen.getByRole('heading', { name: 'Opérations du jour (4)' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: '11:00' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Ajouter une opération' })).toHaveAttribute('href', `/operations/nouvelle?jour=${JOUR}`);
  });

  it('calcule l’écart dès la saisie puis l’enregistre', async () => {
    await semer();
    afficher();
    const champ = await screen.findByLabelText('Balance constatée Western Union');
    await userEvent.type(champ, '40,00');
    await userEvent.tab();
    const wu = screen.getByLabelText('Récapitulatif Western Union');
    expect(texte(wu)).toContain('Écart à vérifier');
    expect(texte(wu)).toContain(formaterMontant(-1_000, 'EUR', { signe: 'toujours' }));

    await userEvent.click(screen.getByRole('button', { name: 'Enregistrer les balances constatées' }));
    await waitFor(async () => expect((await obtenirJournee(JOUR)).balancesConstatees.WU).toBe(4_000));
    expect(await screen.findByText('Balances constatées enregistrées')).toBeInTheDocument();
  });

  it('une saisie illisible ne supprime pas la balance constatée enregistrée (#13)', async () => {
    const { saisirConstatee } = await import('@/donnees/journees');
    await semer();
    await saisirConstatee(JOUR, { WU: 5_000 });
    afficher();
    const champ = await screen.findByLabelText('Balance constatée Western Union');
    await userEvent.clear(champ);
    await userEvent.type(champ, '1 2');
    await userEvent.tab();
    const bouton = screen.getByRole('button', { name: 'Enregistrer les balances constatées' });
    expect(bouton).toBeDisabled();
    expect(screen.getAllByRole('alert').some((a) => /Montant illisible pour Western Union/.test(texte(a)))).toBe(true);
    // Champ vidé : c'est une suppression volontaire, autorisée.
    await userEvent.clear(champ);
    expect(bouton).toBeEnabled();
    await userEvent.type(champ, '-');
    expect(bouton).toBeDisabled();
    expect((await obtenirJournee(JOUR)).balancesConstatees.WU).toBe(5_000);
  });

  it('détaille la part des frais et les dépôts sans effet pour que le récapitulatif s’additionne (#15)', async () => {
    const { mettreAJourParametres } = await import('@/donnees/parametres');
    await mettreAJourParametres({ fraisDansBalance: { WU: 'frais', RIA: 'aucun', MG: 'aucun' }, depotsReduisentBalance: false });
    await creerOperation({ dateHeure: HEURE('09:00'), operateur: 'WU', type: 'ENVOI', montantCentimes: 10_000, fraisCentimes: 450 });
    await creerDepot({ dateHeure: HEURE('15:00'), montantCentimes: 2_000, repartition: [{ operateur: 'WU', montantCentimes: 2_000 }] });
    afficher();
    const wu = await screen.findByLabelText('Récapitulatif Western Union');
    expect(texte(wu)).toContain('Part des frais intégrée');
    expect(texte(wu)).toContain(formaterMontant(450));
    expect(texte(wu)).toContain('sans effet sur la balance');
    expect(texte(wu)).toContain(formaterMontant(10_450));
  });

  it('journée clôturée : montants figés et écart depuis la clôture après une écriture antérieure (#8)', async () => {
    const { cloturerJournee, rouvrirJournee } = await import('@/donnees/journees');
    const { saisirConstatee } = await import('@/donnees/journees');
    await semer();
    await saisirConstatee(JOUR, { WU: 5_000, RIA: 0, MG: 5_000 });
    await cloturerJournee(JOUR);
    // La veille, rouverte au besoin, reçoit +100 € WU.
    await creerOperation({ dateHeure: '2026-11-19T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 10_000 });
    await cloturerJournee('2026-11-19');
    await rouvrirJournee('2026-11-19', 'Vérification de la veille');
    afficher();
    const wu = await screen.findByLabelText('Récapitulatif Western Union');
    expect(texte(wu)).toContain(formaterMontant(5_000));
    expect(texte(wu)).not.toContain('Écart à vérifier');
    const ecart = screen.getByRole('note', { name: 'Écart depuis la clôture' });
    expect(texte(ecart)).toContain(formaterMontant(10_000, 'EUR', { signe: 'toujours' }));
    expect(texte(ecart)).toMatch(/montants figés à la clôture/i);
  });

  it('évalue les niveaux d’écart selon la tolérance', () => {
    expect(evaluerEcart(null, 100, 100)).toEqual({ ecartCentimes: null, niveau: null });
    expect(evaluerEcart(100, 100, 100).niveau).toBe('aucun');
    expect(evaluerEcart(150, 100, 100).niveau).toBe('tolere');
    expect(evaluerEcart(0, 200, 100)).toEqual({ ecartCentimes: -200, niveau: 'alerte' });
  });

  it('clôture la journée : lecture seule et modification refusée', async () => {
    await semer();
    afficher();
    await userEvent.click(await screen.findByRole('button', { name: 'Clôturer la journée' }));
    const dialogue = await screen.findByRole('dialog', { name: 'Clôturer cette journée ?' });
    // Avertissement sur le brouillon restant.
    expect(texte(dialogue)).toContain('1 brouillon');
    await userEvent.click(within(dialogue).getByRole('button', { name: 'Clôturer la journée' }));

    expect(await screen.findByText(/Journée clôturée/)).toBeInTheDocument();
    expect((await obtenirJournee(JOUR)).statut).toBe('cloturee');
    // Plus de saisie ni d'ajout depuis l'écran.
    await waitFor(() => expect(screen.queryByLabelText('Balance constatée Western Union')).toBeNull());
    expect(screen.queryByRole('link', { name: 'Ajouter une opération' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Rouvrir la journée' })).toBeInTheDocument();
    // Le verrou du repository refuse toute modification.
    await expect(creerOperation({ dateHeure: HEURE('16:00'), operateur: 'WU', type: 'ENVOI', montantCentimes: 100 })).rejects.toBeInstanceOf(ErreurJourneeCloturee);
  });

  it('rouvre une journée clôturée avec une justification de 10 caractères minimum', async () => {
    await semer();
    afficher();
    await userEvent.click(await screen.findByRole('button', { name: 'Clôturer la journée' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Clôturer la journée' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Rouvrir la journée' }));

    const dialogue = await screen.findByRole('dialog', { name: 'Rouvrir cette journée ?' });
    await userEvent.type(within(dialogue).getByLabelText(/Justification/), 'court');
    await userEvent.click(within(dialogue).getByRole('button', { name: 'Rouvrir la journée' }));
    expect(within(dialogue).getByText('Saisissez au moins 10 caractères.')).toBeInTheDocument();
    expect((await obtenirJournee(JOUR)).statut).toBe('cloturee');

    await userEvent.type(within(dialogue).getByLabelText(/Justification/), ' erreur de saisie corrigée');
    await userEvent.click(within(dialogue).getByRole('button', { name: 'Rouvrir la journée' }));
    expect(await screen.findByRole('button', { name: 'Clôturer la journée' })).toBeInTheDocument();
    const journee = await obtenirJournee(JOUR);
    expect(journee.statut).toBe('ouverte');
    expect(journee.historique.at(-1)?.justification).toBe('court erreur de saisie corrigée');
    // L'historique affiche la justification.
    expect(await screen.findByText(/Justification : court erreur de saisie corrigée/)).toBeInTheDocument();
  });

  it('annule une opération avec un motif', async () => {
    await semer();
    afficher();
    const boutons = await screen.findAllByRole('button', { name: /Annuler l’opération : Envoi MoneyGram/ });
    await userEvent.click(boutons[0]!);
    const dialogue = await screen.findByRole('dialog');
    await userEvent.type(within(dialogue).getByLabelText(/Motif/), 'Client reparti');
    await userEvent.click(within(dialogue).getByRole('button', { name: 'Annuler l’opération' }));
    await waitFor(async () => {
      const ops = await listerToutesOperations();
      expect(ops.find((o) => o.operateur === 'MG')?.statut).toBe('annulee');
    });
  });
});
