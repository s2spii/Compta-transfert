import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ChampMontant } from './ChampMontant';

const espaces = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

function Controle({ initial = null, onChange = () => undefined, autoriserNegatif = false }: { initial?: number | null; onChange?: (c: number | null) => void; autoriserNegatif?: boolean }) {
  const [valeur, setValeur] = useState<number | null>(initial);
  return (
    <>
      <ChampMontant
        libelle="Montant"
        valeurCentimes={valeur}
        autoriserNegatif={autoriserNegatif}
        onChange={(c) => {
          setValeur(c);
          onChange(c);
        }}
      />
      <button type="button" onClick={() => setValeur(4_200)}>
        Forcer
      </button>
      <output data-testid="valeur">{String(valeur)}</output>
    </>
  );
}

describe('ChampMontant', () => {
  it('pavé numérique mobile et libellé associé', () => {
    render(<Controle />);
    const champ = screen.getByLabelText('Montant');
    expect(champ).toHaveAttribute('inputmode', 'decimal');
    expect(champ).toHaveAttribute('autocomplete', 'off');
  });

  it('convertit la saisie française en centimes et reformate à la sortie du champ', async () => {
    const onChange = vi.fn();
    render(<Controle onChange={onChange} />);
    const champ = screen.getByLabelText('Montant');
    await userEvent.type(champ, '1234,5');
    expect(onChange).toHaveBeenLastCalledWith(123_450);
    await userEvent.tab();
    expect(espaces((champ as HTMLInputElement).value)).toBe('1 234,50');
    expect(screen.getByTestId('valeur')).toHaveTextContent('123450');
  });

  it('signale un montant invalide après la sortie du champ', async () => {
    const onChange = vi.fn();
    render(<Controle onChange={onChange} />);
    const champ = screen.getByLabelText('Montant');
    await userEvent.type(champ, '12,3,4');
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(screen.queryByText(/invalide/i)).toBeNull();
    await userEvent.tab();
    expect(champ).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(/Montant invalide/)).toBeInTheDocument();
    expect((champ as HTMLInputElement).value).toBe('12,3,4');
  });

  it('refuse les montants négatifs sauf si autorisés', async () => {
    const { unmount } = render(<Controle />);
    await userEvent.type(screen.getByLabelText('Montant'), '-5');
    await userEvent.tab();
    expect(screen.getByText(/positif/)).toBeInTheDocument();
    unmount();
    render(<Controle autoriserNegatif />);
    await userEvent.type(screen.getByLabelText('Montant'), '-5');
    expect(screen.getByTestId('valeur')).toHaveTextContent('-500');
  });

  it('suit une valeur imposée de l’extérieur', async () => {
    render(<Controle initial={1_000} />);
    const champ = screen.getByLabelText<HTMLInputElement>('Montant');
    expect(champ.value).toBe('10,00');
    await userEvent.click(screen.getByRole('button', { name: 'Forcer' }));
    expect(champ.value).toBe('42,00');
  });

  it('vider le champ renvoie null', async () => {
    const onChange = vi.fn();
    render(<Controle initial={1_000} onChange={onChange} />);
    await userEvent.clear(screen.getByLabelText('Montant'));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});

describe('ChampMontant : saisie illisible distinguée du champ vidé (revue #13)', () => {
  it('signale une saisie illisible par le second argument de onChange', async () => {
    const u = userEvent.setup();
    const appels: [number | null, boolean][] = [];
    function Parent() {
      const [valeur, setValeur] = useState<number | null>(500);
      return (
        <ChampMontant
          libelle="Montant"
          valeurCentimes={valeur}
          autoriserNegatif
          onChange={(c, etat) => {
            appels.push([c, etat.invalide]);
            setValeur(c);
          }}
        />
      );
    }
    render(<Parent />);
    const champ = screen.getByLabelText('Montant');
    await u.clear(champ);
    expect(appels.at(-1)).toEqual([null, false]);
    await u.type(champ, '1 2');
    expect(appels.at(-1)).toEqual([null, true]);
    await u.clear(champ);
    await u.type(champ, '-');
    expect(appels.at(-1)).toEqual([null, true]);
    await u.type(champ, '3');
    expect(appels.at(-1)).toEqual([-300, false]);
  });
});
