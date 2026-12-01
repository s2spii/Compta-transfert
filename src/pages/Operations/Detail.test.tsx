/**
 * Détail d'une opération : édition protégée contre les brouillons périmés (revue #7) et
 * signalement des doublons possibles (suite de l'import, D-17).
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db, viderBase } from '@/donnees/db';
import { creerOperation, modifierOperation } from '@/donnees/operations';
import { etatDepuisOperation } from './formulaire';
import PageDetailOperation from './Detail';
import { rendreAvecRoutes } from './outilsTest';

const PREFIXE = 'compta-transfert:brouillon:';

function ecrireBrouillon(cle: string, valeur: unknown) {
  localStorage.setItem(PREFIXE + cle, JSON.stringify({ v: 1, enregistreLe: '2026-11-30T09:00:00.000Z', valeur }));
}

function ouvrir(id: string) {
  rendreAvecRoutes([{ path: '/operations/:id', Component: PageDetailOperation }], `/operations/${id}`);
}

beforeEach(async () => {
  await viderBase();
  localStorage.clear();
});
afterEach(() => localStorage.clear());

describe('modification d’une opération : brouillon et version (revue #7)', () => {
  it('ignore un brouillon abandonné sur une version antérieure : aucune modification intermédiaire n’est écrasée', async () => {
    const u = userEvent.setup();
    const op = await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 10_000 });
    // Montant modifié puis abandonné (« Quitter la page ») : brouillon conservé, sous l'ancienne clé et la clé versionnée.
    const abandonne = { ...etatDepuisOperation(op), montantCentimes: 99_900 };
    ecrireBrouillon(`operation-${op.id}`, abandonne);
    ecrireBrouillon(`operation-${op.id}-v${op.version}`, abandonne);
    // Modification intermédiaire (autre poste) : 120 €.
    await modifierOperation(op.id, { montantCentimes: 12_000 });

    ouvrir(op.id);
    await u.click(await screen.findByRole('button', { name: 'Modifier' }));
    expect(screen.getByRole('textbox', { name: 'Montant' })).toHaveValue('120,00');
    expect(screen.queryByText(/brouillon.*retrouvé/i)).toBeNull();
    const details = screen.queryByRole('button', { name: 'Plus de détails' });
    if (details) await u.click(details);
    await u.type(screen.getByRole('textbox', { name: 'Commentaire' }), 'Client fidèle');
    await u.click(screen.getByRole('button', { name: 'Enregistrer les modifications' }));

    await waitFor(async () => expect((await db.operations.get(op.id))?.commentaire).toBe('Client fidèle'));
    expect((await db.operations.get(op.id))?.montantCentimes).toBe(12_000);
    // Les brouillons périmés ont été retirés du stockage local.
    expect(localStorage.getItem(PREFIXE + `operation-${op.id}-v${op.version}`)).toBeNull();
    expect(localStorage.getItem(PREFIXE + `operation-${op.id}`)).toBeNull();
  });

  it('restaure le brouillon de la même version avec un bandeau, et détecte une modification concurrente', async () => {
    const u = userEvent.setup();
    const op = await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 10_000 });
    ecrireBrouillon(`operation-${op.id}-v${op.version}`, { ...etatDepuisOperation(op), montantCentimes: 15_000 });

    ouvrir(op.id);
    await u.click(await screen.findByRole('button', { name: 'Modifier' }));
    const bandeau = screen.getByRole('status', { name: 'Brouillon restauré' });
    expect(bandeau).toHaveTextContent(/modifications non enregistrées.*retrouvées/i);
    expect(screen.getByRole('textbox', { name: 'Montant' })).toHaveValue('150,00');

    // Un autre poste modifie l'opération pendant l'édition : l'enregistrement est refusé.
    await modifierOperation(op.id, { commentaire: 'Autre poste' });
    await u.click(screen.getByRole('button', { name: 'Enregistrer les modifications' }));
    expect(await screen.findByText(/modifié entre-temps/i)).toBeInTheDocument();
    expect((await db.operations.get(op.id))?.montantCentimes).toBe(10_000);
  });

  it('« Repartir de la version enregistrée » abandonne le brouillon restauré', async () => {
    const u = userEvent.setup();
    const op = await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 10_000 });
    ecrireBrouillon(`operation-${op.id}-v${op.version}`, { ...etatDepuisOperation(op), montantCentimes: 15_000 });
    ouvrir(op.id);
    await u.click(await screen.findByRole('button', { name: 'Modifier' }));
    await u.click(within(screen.getByRole('status', { name: 'Brouillon restauré' })).getByRole('button', { name: 'Repartir de la version enregistrée' }));
    expect(screen.getByRole('textbox', { name: 'Montant' })).toHaveValue('100,00');
  });
});

describe('modification d’une opération — double déclenchement (revue K, défaut n° 2)', () => {
  it('deux soumissions dans la même tâche n’enregistrent qu’une modification, sans faux conflit', async () => {
    const u = userEvent.setup();
    const op = await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 10_000 });
    ouvrir(op.id);
    await u.click(await screen.findByRole('button', { name: 'Modifier' }));
    const montant = screen.getByRole('textbox', { name: 'Montant' });
    await u.clear(montant);
    await u.type(montant, '150');
    const bouton = screen.getByRole('button', { name: 'Enregistrer les modifications' });
    bouton.click();
    bouton.click();
    await waitFor(async () => expect((await db.operations.get(op.id))?.montantCentimes).toBe(15_000));
    await new Promise((r) => setTimeout(r, 300));
    expect(await db.audit.where('action').equals('modification').count()).toBe(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('doublon possible (suite de l’import, D-17)', () => {
  it('affiche un badge « Doublon possible de … » avec un lien vers l’opération répétée', async () => {
    const original = await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 10_000 });
    const copie = await creerOperation({ dateHeure: '2026-11-30T10:02:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 10_000, statut: 'brouillon' });
    await db.operations.update(copie.id, { doublonPotentielDe: original.id });

    ouvrir(copie.id);
    const lien = await screen.findByRole('link', { name: /Doublon possible de l’opération du 30\/11\/2026 11:00/ });
    expect(lien).toHaveAttribute('href', `/operations/${original.id}`);
  });
});
