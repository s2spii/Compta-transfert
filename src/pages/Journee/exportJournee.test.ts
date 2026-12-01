import { describe, expect, it } from 'vitest';
import { figerCloture, recapJournee } from '@/domaine/calculs/journee';
import { fabriquerDepot, fabriquerJournee, fabriquerOperation, parametres } from '@/test/fabriques';
import { construireLignesJournee } from './exportJournee';

const espaces = (s: string) => s.replace(/[\u202f\u00a0]/g, ' ');

describe('export de la journée', () => {
  it('détaille la part des frais et les dépôts sans effet sur la balance (#15)', () => {
    const p = parametres({ fraisDansBalance: { WU: 'frais', RIA: 'aucun', MG: 'aucun' }, depotsReduisentBalance: false });
    const ops = [fabriquerOperation({ dateHeure: '2026-12-01T09:00:00.000Z', montantCentimes: 10_000, fraisCentimes: 450 })];
    const depots = [fabriquerDepot({ dateHeure: '2026-12-01T16:00:00.000Z', montantCentimes: 2_000 })];
    const recap = recapJournee('2026-12-01', ops, depots, undefined, p);
    const [wu, , , total] = construireLignesJournee(recap, [], []);
    expect(espaces(wu!.detail)).toContain('Part des frais 4,50 €');
    expect(espaces(wu!.detail)).toContain('Dépôts 20,00 € (sans effet sur la balance)');
    expect(wu!.montantCentimes).toBe(10_450);
    expect(espaces(total!.detail)).toContain('Part des frais 4,50 €');
  });

  it('signale les montants figés et l’écart depuis la clôture (#8)', () => {
    const p = parametres();
    const ops = [fabriquerOperation({ dateHeure: '2026-12-01T09:00:00.000Z', montantCentimes: 10_000 })];
    const journee = fabriquerJournee({ jour: '2026-12-01', statut: 'cloturee', figee: figerCloture('2026-12-01', ops, [], p, '2026-12-01T20:00:00.000Z') });
    const ajout = fabriquerOperation({ dateHeure: '2026-11-30T09:00:00.000Z', montantCentimes: 500 });
    const recap = recapJournee('2026-12-01', [...ops, ajout], [], journee, p);
    const lignes = construireLignesJournee(recap, [], []);
    expect(espaces(lignes.at(-1)!.detail)).toMatch(/Montants figés à la clôture ; écart depuis la clôture \+5,00 €/);
  });
});
