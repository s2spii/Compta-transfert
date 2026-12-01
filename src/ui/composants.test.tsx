import { act, render, renderHook, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BadgeOperateur, BadgeStatut } from './Badge';
import { ConfirmerDialogue, Dialogue } from './Dialogue';
import { useBrouillonFormulaire } from './hooks';
import { MontantAffiche } from './MontantAffiche';
import { EnTetePage, Onglets, Pagination } from './Navigation';
import { Tableau } from './Tableau';
import { FournisseurToasts, useToast } from './Toasts';

const espaces = (s: string | null) => (s ?? '').replace(/[\u00a0\u202f]/g, ' ');

describe('MontantAffiche / badges', () => {
  it('affiche le signe et colore les montants négatifs', () => {
    render(
      <>
        <MontantAffiche centimes={-12_345} />
        <MontantAffiche centimes={500} signe="toujours" ton="bic" />
      </>,
    );
    const negatif = screen.getByText((t) => espaces(t) === '-123,45 €');
    expect(negatif).toHaveClass('text-negatif', 'chiffres');
    expect(screen.getByText((t) => espaces(t) === '+5,00 €')).toHaveClass('text-bic');
  });

  it('badge opérateur avec libellé complet accessible et badge de statut', () => {
    render(
      <>
        <BadgeOperateur operateur="WU" />
        <BadgeOperateur operateur="MG" format="long" />
        <BadgeStatut entite="operation" statut="brouillon" />
        <BadgeStatut entite="depot" statut="valide" />
      </>,
    );
    expect(screen.getByTitle('Western Union')).toHaveTextContent('WU');
    expect(screen.getByText('MoneyGram')).toBeInTheDocument();
    expect(screen.getByText('Brouillon')).toHaveClass('text-attention');
    expect(screen.getByText('Validé')).toHaveClass('text-succes');
  });
});

describe('Dialogue', () => {
  it('s’ouvre, place le focus, se ferme avec Échap et rend le focus au déclencheur', async () => {
    function Exemple() {
      const [ouvert, setOuvert] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOuvert(true)}>
            Ouvrir
          </button>
          <Dialogue ouvert={ouvert} onFermer={() => setOuvert(false)} titre="Nouvelle note">
            <input aria-label="Note" />
          </Dialogue>
        </>
      );
    }
    render(<Exemple />);
    const declencheur = screen.getByRole('button', { name: 'Ouvrir' });
    await userEvent.click(declencheur);
    const dialogue = screen.getByRole('dialog', { name: 'Nouvelle note' });
    expect(dialogue).toHaveAttribute('open');
    expect(screen.getByLabelText('Note')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(declencheur).toHaveFocus();
  });
});

describe('ConfirmerDialogue', () => {
  it('exige une justification minimale puis confirme et se ferme', async () => {
    const onConfirmer = vi.fn();
    const onFermer = vi.fn();
    render(
      <ConfirmerDialogue
        ouvert
        onFermer={onFermer}
        titre="Rouvrir la journée ?"
        message="La journée redeviendra modifiable."
        libelleConfirmer="Rouvrir"
        justification={{ libelle: 'Justification', minimum: 10 }}
        onConfirmer={onConfirmer}
      />,
    );
    await userEvent.type(screen.getByLabelText(/Justification/), 'court');
    await userEvent.click(screen.getByRole('button', { name: 'Rouvrir' }));
    expect(onConfirmer).not.toHaveBeenCalled();
    expect(screen.getByText('Saisissez au moins 10 caractères.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Justification/), ' mais suffisant');
    await userEvent.click(screen.getByRole('button', { name: 'Rouvrir' }));
    expect(onConfirmer).toHaveBeenCalledWith('court mais suffisant');
    expect(onFermer).toHaveBeenCalled();
  });

  it('affiche l’erreur métier et reste ouvert', async () => {
    const { ErreurEtatInvalide } = await import('@/donnees/erreurs');
    const onFermer = vi.fn();
    render(
      <ConfirmerDialogue
        ouvert
        onFermer={onFermer}
        titre="Supprimer ?"
        message="L’opération ira dans la corbeille."
        onConfirmer={() => Promise.reject(new ErreurEtatInvalide('Déjà supprimée.'))}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Déjà supprimée.');
    expect(onFermer).not.toHaveBeenCalled();
  });
});

describe('Toasts', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('annonce les messages dans une région aria-live et les retire après le délai', () => {
    vi.useFakeTimers();
    function Declencheur() {
      const toast = useToast();
      return (
        <>
          <button type="button" onClick={() => toast.succes('Opération enregistrée')}>
            Succès
          </button>
          <button type="button" onClick={() => toast.erreur('Échec')}>
            Erreur
          </button>
        </>
      );
    }
    render(
      <FournisseurToasts>
        <Declencheur />
      </FournisseurToasts>,
    );
    act(() => screen.getByRole('button', { name: 'Succès' }).click());
    act(() => screen.getByRole('button', { name: 'Erreur' }).click());
    expect(screen.getByRole('status')).toHaveTextContent('Opération enregistrée');
    expect(screen.getByRole('alert')).toHaveTextContent('Échec');
    expect(screen.getByRole('status').parentElement).toHaveAttribute('aria-live', 'polite');
    act(() => {
      vi.advanceTimersByTime(5_100);
    });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('annonce aussi dans le dialogue modal ouvert (le reste de la page y est inerte)', async () => {
    const user = userEvent.setup();
    function Page() {
      const toast = useToast();
      const [ouvert, setOuvert] = useState(true);
      return (
        <Dialogue ouvert={ouvert} onFermer={() => setOuvert(false)} titre="Exporter">
          <button type="button" onClick={() => toast.erreur('Export impossible')}>
            Lancer
          </button>
          <button
            type="button"
            onClick={() => {
              toast.succes('Export terminé');
              setOuvert(false);
            }}
          >
            Terminer
          </button>
        </Dialogue>
      );
    }
    render(
      <FournisseurToasts>
        <Page />
      </FournisseurToasts>,
    );
    const dialogue = screen.getByRole('dialog', { name: 'Exporter' });
    await user.click(within(dialogue).getByRole('button', { name: 'Lancer' }));
    // Toast visible (région de la page) ET annonce assertive dans le dialogue.
    expect(screen.getByRole('alert')).toHaveTextContent('Export impossible');
    expect(dialogue.querySelector('[data-annonces="assertive"]')).toHaveTextContent('Export impossible');
    expect(dialogue.querySelector('[data-annonces="assertive"]')).toHaveAttribute('aria-live', 'assertive');

    // Toast émis en fermant le dialogue : annoncé par la région de la page, pas dans le dialogue.
    await user.click(within(dialogue).getByRole('button', { name: 'Terminer' }));
    expect(screen.getByRole('status')).toHaveTextContent('Export terminé');
    expect(document.querySelector('[data-annonces="polite"]')).toBeNull();
  });

  it('useToast hors fournisseur lève une erreur explicite', () => {
    expect(() => renderHook(() => useToast())).toThrow(/FournisseurToasts/);
  });
});

describe('Tableau', () => {
  it('rend un tableau (PC) et des cartes (mobile) avec liens de détail', () => {
    const lignes = [
      { id: 'a', nom: 'Envoi', montant: 100 },
      { id: 'b', nom: 'Réception', montant: 200 },
    ];
    render(
      <MemoryRouter>
        <Tableau
          legende="Opérations"
          lignes={lignes}
          cleLigne={(l) => l.id}
          lienLigne={(l) => `/operations/${l.id}`}
          colonnes={[
            { cle: 'nom', entete: 'Nature', rendu: (l) => l.nom },
            { cle: 'montant', entete: 'Montant', alignement: 'droite', rendu: (l) => <MontantAffiche centimes={l.montant} /> },
          ]}
        />
      </MemoryRouter>,
    );
    const table = screen.getByRole('table', { name: 'Opérations' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getByRole('link', { name: 'Envoi' })).toHaveAttribute('href', '/operations/a');
    const cartes = screen.getByRole('list', { name: 'Opérations' });
    expect(within(cartes).getAllByRole('listitem')).toHaveLength(2);
  });

  it('affiche l’état vide', () => {
    render(<Tableau legende="X" lignes={[]} cleLigne={() => ''} colonnes={[]} vide={<p>Aucune opération</p>} />);
    expect(screen.getByText('Aucune opération')).toBeInTheDocument();
  });
});

describe('Navigation', () => {
  it('Pagination', async () => {
    const onChange = vi.fn();
    render(<Pagination total={120} offset={50} limite={50} onChange={onChange} libelleElements="opérations" />);
    expect(screen.getByRole('navigation', { name: 'Pagination' })).toHaveTextContent('51–100 sur 120 opérations');
    await userEvent.click(screen.getByRole('button', { name: 'Suivant' }));
    expect(onChange).toHaveBeenCalledWith(100);
    await userEvent.click(screen.getByRole('button', { name: 'Précédent' }));
    expect(onChange).toHaveBeenCalledWith(0);
  });

  it('Onglets au clavier (flèches)', async () => {
    function Exemple() {
      const [actif, setActif] = useState<'a' | 'b' | 'c'>('a');
      return (
        <Onglets
          libelle="Vues"
          actif={actif}
          onChange={setActif}
          onglets={[
            { id: 'a', libelle: 'Jour' },
            { id: 'b', libelle: 'Semaine' },
            { id: 'c', libelle: 'Mois', compteur: 3 },
          ]}
        >
          Contenu {actif}
        </Onglets>
      );
    }
    render(<Exemple />);
    const jour = screen.getByRole('tab', { name: 'Jour' });
    expect(jour).toHaveAttribute('aria-selected', 'true');
    jour.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Semaine' })).toHaveFocus();
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Contenu b');
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(screen.getByRole('tab', { name: /Mois/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('EnTetePage définit le titre du document et le lien de retour', () => {
    render(
      <MemoryRouter>
        <EnTetePage titre="Dépôts" retour={{ vers: '/', libelle: 'Accueil' }} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Dépôts' })).toBeInTheDocument();
    expect(document.title).toBe('Dépôts — Compta-Transfert');
    expect(screen.getByRole('link', { name: 'Accueil' })).toHaveAttribute('href', '/');
  });
});

describe('useBrouillonFormulaire', () => {
  afterEach(() => {
    localStorage.clear();
    vi.useRealTimers();
  });

  it('sauvegarde après un délai, restaure, puis efface', () => {
    vi.useFakeTimers();
    const premier = renderHook(() => useBrouillonFormulaire('test', { montant: '' }, { delaiMs: 300 }));
    expect(premier.result.current.restaure).toBe(false);
    act(() => premier.result.current.setValeur({ montant: '12,50' }));
    expect(premier.result.current.modifie).toBe(true);
    expect(localStorage.getItem('compta-transfert:brouillon:test')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(localStorage.getItem('compta-transfert:brouillon:test')).toContain('12,50');
    premier.unmount();

    const second = renderHook(() => useBrouillonFormulaire('test', { montant: '' }, { delaiMs: 300 }));
    expect(second.result.current.restaure).toBe(true);
    expect(second.result.current.valeur).toEqual({ montant: '12,50' });
    act(() => second.result.current.effacer());
    expect(second.result.current.valeur).toEqual({ montant: '' });
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(localStorage.getItem('compta-transfert:brouillon:test')).toBeNull();
  });
});
