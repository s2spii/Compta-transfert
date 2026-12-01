/**
 * Revue K (défaut n° 2) : verrou synchrone contre le double déclenchement d'une action qui écrit.
 */
import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { useActionUnique } from './actionUnique';
import { ConfirmerDialogue } from './Dialogue';

function promesseManuelle() {
  let resoudre!: () => void;
  let rejeter!: (e: unknown) => void;
  const promesse = new Promise<void>((r, j) => {
    resoudre = r;
    rejeter = j;
  });
  return { promesse, resoudre, rejeter };
}

describe('useActionUnique', () => {
  it('deux appels dans la même tâche n’exécutent l’action qu’une fois', async () => {
    const { result } = renderHook(() => useActionUnique());
    const porte = promesseManuelle();
    const action = vi.fn(() => porte.promesse);
    let premier!: Promise<unknown>;
    let second!: Promise<unknown>;
    act(() => {
      premier = result.current.executer(action, 'a');
      second = result.current.executer(action, 'b');
    });
    expect(action).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ enCours: true, cle: 'a' });
    await act(async () => {
      porte.resoudre();
      await Promise.all([premier, second]);
    });
    expect(await second).toBeUndefined();
    expect(result.current).toMatchObject({ enCours: false, cle: null });
  });

  it('lève le verrou après une erreur (propagée) : l’action peut être relancée', async () => {
    const { result } = renderHook(() => useActionUnique());
    await act(async () => {
      await expect(result.current.executer(() => Promise.reject(new Error('échec')))).rejects.toThrow('échec');
    });
    const action = vi.fn(() => Promise.resolve(42));
    let resultat: unknown;
    await act(async () => {
      resultat = await result.current.executer(action);
    });
    expect(action).toHaveBeenCalledTimes(1);
    expect(resultat).toBe(42);
  });
});

describe('ConfirmerDialogue — double confirmation (défaut n° 2)', () => {
  it('un double clic sur le bouton de confirmation n’exécute l’action qu’une fois', async () => {
    const porte = promesseManuelle();
    const onConfirmer = vi.fn(() => porte.promesse);
    render(<ConfirmerDialogue ouvert onFermer={() => undefined} titre="Supprimer ?" message="Définitif." libelleConfirmer="Supprimer" onConfirmer={onConfirmer} />);
    const bouton = screen.getByRole('button', { name: 'Supprimer' });
    act(() => {
      bouton.click();
      bouton.click();
    });
    await userEvent.dblClick(bouton);
    expect(onConfirmer).toHaveBeenCalledTimes(1);
    await act(async () => {
      porte.resoudre();
      await porte.promesse;
    });
  });
});
