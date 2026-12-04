import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, viderBase } from '@/donnees/db';
import { lireParametres } from '@/donnees/parametres';
import { creerOperation } from '@/donnees/operations';
import { modifierEtatSynchro, oublierSynchroLocale } from '@/donnees/synchro/etat';
import type { SauvegardeValidee } from '@/sauvegarde/format';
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

describe('Paramètres › À propos', () => {
  it('synchronisation inactive : tout reste sur l’appareil', async () => {
    await oublierSynchroLocale();
    monter();
    const aPropos = await section('À propos');
    expect(await within(aPropos).findByText(/Aucune donnée ne quitte cet appareil/)).toBeInTheDocument();
    expect(within(aPropos).queryByText(/synchronisées entre vos appareils/)).not.toBeInTheDocument();
  });

  it('synchronisation active : la promesse dit que les données circulent, uniquement chiffrées', async () => {
    await modifierEtatSynchro({ actif: true, raccordement: 'fait' });
    monter();
    const aPropos = await section('À propos');
    expect(
      await within(aPropos).findByText(
        'Vos données sont synchronisées entre vos appareils, uniquement chiffrées : ni l’hébergeur ni la base de données ne peuvent les lire.',
      ),
    ).toBeInTheDocument();
    expect(within(aPropos).queryByText(/Aucune donnée ne quitte cet appareil/)).not.toBeInTheDocument();
    await oublierSynchroLocale();
  });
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

  it('retire les données de démonstration après confirmation, sans toucher aux données réelles (#14)', async () => {
    const u = userEvent.setup();
    const { chargerDonneesDemo } = await import('@/donnees/demo');
    await chargerDonneesDemo({ maintenant: new Date('2026-12-01T15:00:00.000Z') });
    const reelle = await creerOperation({ dateHeure: '2026-12-01T14:00:00.000Z', operateur: 'MG', type: 'ENVOI', montantCentimes: 4_200 });
    monter();
    const demo = await section('Données de démonstration');
    expect(await within(demo).findByText(/données de démonstration sont présentes/i)).toBeInTheDocument();
    await u.click(within(demo).getByRole('button', { name: 'Retirer les données de démonstration' }));
    const dialogue = await screen.findByRole('dialog', { name: /retirer les données de démonstration/i });
    expect(within(dialogue).getByText(/vos opérations et dépôts réels sont conservés/i)).toBeInTheDocument();
    await u.click(within(dialogue).getByRole('button', { name: 'Retirer définitivement' }));
    await waitFor(async () => expect(await db.operations.toArray()).toEqual([reelle]));
    expect(await db.journees.count()).toBe(0);
    expect(await within(demo).findByText(/indisponible/i)).toBeInTheDocument();
  });

  it('la confirmation du retrait nomme les journées réelles clôturées à refiger (revue K, défaut n° 4)', async () => {
    const u = userEvent.setup();
    const { chargerDonneesDemo } = await import('@/donnees/demo');
    const { cloturerJournee } = await import('@/donnees/journees');
    await chargerDonneesDemo({ maintenant: new Date('2026-11-24T19:00:00.000Z') });
    await creerOperation({ dateHeure: '2026-11-25T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 10_000 });
    await cloturerJournee('2026-11-25');
    monter();
    const demo = await section('Données de démonstration');
    await u.click(await within(demo).findByRole('button', { name: 'Retirer les données de démonstration' }));
    const dialogue = await screen.findByRole('dialog', { name: /retirer les données de démonstration/i });
    const note = await within(dialogue).findByRole('note');
    expect(normaliser(note.textContent)).toMatch(/25\/11\/2026.*figée à nouveau, sans les données de démonstration/);
    await u.click(within(dialogue).getByRole('button', { name: 'Retirer définitivement' }));
    await waitFor(async () => expect((await db.journees.get('2026-11-25'))?.historique.at(-1)?.action).toBe('refigeage'));
    expect((await db.journees.get('2026-11-25'))?.figee?.global.ouvertureCentimes).toBe(0);
  });

  it('n’offre pas la démo sur une base qui contient déjà un dépôt ou une journée (#14)', async () => {
    const { saisirConstatee } = await import('@/donnees/journees');
    await saisirConstatee('2026-11-20', { WU: 123 });
    monter();
    const demo = await section('Données de démonstration');
    expect(await within(demo).findByText(/indisponible/i)).toBeInTheDocument();
    expect(within(demo).queryByRole('button', { name: /charger/i })).toBeNull();
  });

  it('après un téléchargement, ne date la sauvegarde qu’une fois l’enregistrement confirmé (#19)', async () => {
    const u = userEvent.setup();
    const creer = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:sauvegarde');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    try {
      await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 1000 });
      monter();
      await u.click(await screen.findByRole('button', { name: 'Exporter une sauvegarde' }));
      const dialogue = await screen.findByRole('dialog', { name: 'Exporter une sauvegarde' });
      await u.click(within(dialogue).getByRole('button', { name: 'Exporter' }));
      expect(await within(dialogue).findByText('Le fichier a-t-il bien été enregistré ?')).toBeInTheDocument();
      expect(creer).toHaveBeenCalled();
      expect((await lireParametres()).derniereSauvegardeLe).toBeNull();
      await u.click(within(dialogue).getByRole('button', { name: 'Oui, il est enregistré' }));
      await waitFor(async () => expect((await lireParametres()).derniereSauvegardeLe).not.toBeNull());
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('« Non, recommencer » ne date pas la sauvegarde (#19)', async () => {
    const u = userEvent.setup();
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:sauvegarde');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    try {
      await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 1000 });
      monter();
      await u.click(await screen.findByRole('button', { name: 'Exporter une sauvegarde' }));
      const dialogue = await screen.findByRole('dialog', { name: 'Exporter une sauvegarde' });
      await u.click(within(dialogue).getByRole('button', { name: 'Exporter' }));
      await u.click(await within(dialogue).findByRole('button', { name: 'Non, recommencer' }));
      expect(await within(dialogue).findByRole('button', { name: 'Exporter' })).toBeInTheDocument();
      expect((await lireParametres()).derniereSauvegardeLe).toBeNull();
      expect((await db.audit.toArray()).some((e) => e.action === 'sauvegarde')).toBe(false);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('l’aperçu de restauration annonce les justificatifs disponibles en téléchargement seulement (revue K, D-16)', async () => {
    const { DialogueRestauration } = await import('./DialogueRestauration');
    const { FORMAT_SAUVEGARDE } = await import('@/sauvegarde/format');
    const zero = { operations: 0, depots: 0, piecesJointes: 0, journees: 0, importLots: 0, profilsImport: 0, audit: 0, outbox: 0, parametres: 0 };
    const piece = { id: 'pj-gif', nom: 'bordereau.gif', typeMime: 'application/octet-stream', tailleOctets: 3, contenu: new Blob(['GIF']), creeLe: '2026-11-30T16:30:00.000Z' };
    const sauvegarde: SauvegardeValidee = {
      meta: { format: FORMAT_SAUVEGARDE, versionFormat: 1, versionSchema: 1, versionApp: '0.1.0', creeLe: '2026-11-30T20:00:00.000Z', poste: 'Caisse', piecesJointes: 'fichiers' as const, compteurs: { ...zero, piecesJointes: 1 } },
      tables: { operations: [], depots: [], piecesJointes: [piece], journees: [], importLots: [], profilsImport: [], audit: [], outbox: [], parametres: [] },
      piecesRetypees: [{ id: 'pj-gif', nom: 'bordereau.gif', typeMimeOrigine: 'image/gif' }],
    };
    render(
      <FournisseurToasts>
        <DialogueRestauration etape={{ type: 'apercu', nom: 'sauvegarde.zip', sauvegarde, actuels: zero }} onEtape={() => undefined} onFermer={() => undefined} onAutreFichier={() => undefined} />
      </FournisseurToasts>,
    );
    const dialogue = await screen.findByRole('dialog', { name: 'Restaurer une sauvegarde' });
    expect(normaliser(within(dialogue).getByRole('note').textContent)).toMatch(/1 justificatif d’un format non pris en charge sera disponible en téléchargement seulement/);
  });

  it('l’aperçu de restauration annonce le retour de tous les appareils quand la synchro est active', async () => {
    const { DialogueRestauration } = await import('./DialogueRestauration');
    const { FORMAT_SAUVEGARDE } = await import('@/sauvegarde/format');
    const { modifierEtatSynchro } = await import('@/donnees/synchro/etat');
    const zero = { operations: 0, depots: 0, piecesJointes: 0, journees: 0, importLots: 0, profilsImport: 0, audit: 0, outbox: 0, parametres: 0 };
    const sauvegarde: SauvegardeValidee = {
      meta: { format: FORMAT_SAUVEGARDE, versionFormat: 1, versionSchema: 1, versionApp: '0.1.0', creeLe: '2026-11-30T20:00:00.000Z', poste: 'Caisse', piecesJointes: 'fichiers' as const, compteurs: zero },
      tables: { operations: [], depots: [], piecesJointes: [], journees: [], importLots: [], profilsImport: [], audit: [], outbox: [], parametres: [] },
    };
    const vue = () => (
      <FournisseurToasts>
        <DialogueRestauration etape={{ type: 'apercu', nom: 's.zip', sauvegarde, actuels: zero }} onEtape={() => undefined} onFermer={() => undefined} onAutreFichier={() => undefined} />
      </FournisseurToasts>
    );
    const { unmount } = render(vue());
    await screen.findByRole('dialog', { name: 'Restaurer une sauvegarde' });
    expect(screen.queryByText(/Tous vos appareils reviendront à cet état\./)).toBeNull();
    unmount();
    await modifierEtatSynchro({ actif: true });
    render(vue());
    expect(await screen.findByText(/Tous vos appareils reviendront à cet état\./)).toBeInTheDocument();
  });

  it('la confirmation de restauration d’un instantané annonce le retour de tous les appareils quand la synchro est active', async () => {
    const u = userEvent.setup();
    const { creerInstantane } = await import('@/sauvegarde/instantanes');
    const { modifierEtatSynchro } = await import('@/donnees/synchro/etat');
    await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 1000 });
    await creerInstantane('manuel');
    await modifierEtatSynchro({ actif: true });
    monter();
    await section('Sauvegarde');
    await u.click(await screen.findByRole('button', { name: /Restaurer l’instantané du/ }));
    const dialogue = await screen.findByRole('alertdialog').catch(() => screen.findByRole('dialog'));
    expect(within(dialogue).getByText(/Tous vos appareils reviendront à cet état\./)).toBeInTheDocument();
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
