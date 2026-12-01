import { describe, expect, it } from 'vitest';
import { evaluerRobustesse, LONGUEUR_MIN_MOT_DE_PASSE } from './robustesse';

describe('evaluerRobustesse', () => {
  it('exige au moins 10 caractères pour être acceptable', () => {
    expect(LONGUEUR_MIN_MOT_DE_PASSE).toBe(10);
    expect(evaluerRobustesse('').acceptable).toBe(false);
    expect(evaluerRobustesse('Ab1!xyz').acceptable).toBe(false);
  });

  it('note très faible les mots de passe courants ou répétitifs', () => {
    for (const mdp of ['motdepasse', 'azertyuiop', '1234567890', 'aaaaaaaaaaaa', 'password123']) {
      const r = evaluerRobustesse(mdp);
      expect(r.score, mdp).toBeLessThanOrEqual(1);
      expect(r.acceptable, mdp).toBe(false);
    }
  });

  it('progresse avec la longueur et la variété', () => {
    const moyen = evaluerRobustesse('epicerie2026');
    const bon = evaluerRobustesse('Epicerie-Rue-Haute-2026');
    const excellent = evaluerRobustesse('cheval agrafe batterie correcte orange');
    expect(moyen.score).toBeGreaterThanOrEqual(2);
    expect(bon.score).toBeGreaterThan(moyen.score);
    expect(excellent.score).toBe(4);
    expect(excellent.libelle).toBe('Excellent');
    expect(bon.acceptable).toBe(true);
  });

  it('donne un conseil en français tant que le score n’est pas maximal', () => {
    expect(evaluerRobustesse('epicerie2026').conseil).toMatch(/\w/);
    expect(evaluerRobustesse('cheval agrafe batterie correcte orange').conseil).toBeNull();
  });
});
