import { describe, expect, it } from 'vitest';
import { avecParametres, filtresDepuisUrl, offsetDepuisUrl } from './filtres';

const p = (s: string) => new URLSearchParams(s);

describe('filtres ⇄ URL', () => {
  it('lit les filtres de l’URL en ignorant les valeurs invalides', () => {
    expect(filtresDepuisUrl(p('statut=brouillon,bidon&operateur=wu,RIA,XX&type=envoi&debut=2026-12-01&fin=nimporte&min=12,5&q=%20abc%20&corbeille=inclure'))).toEqual({
      statuts: ['brouillon'],
      operateurs: ['WU', 'RIA'],
      types: ['ENVOI'],
      debut: '2026-12-01',
      montantMinCentimes: 1_250,
      texte: 'abc',
      supprimees: 'inclure',
    });
  });

  it('`jour` équivaut à debut = fin ; `import` filtre sur un lot', () => {
    expect(filtresDepuisUrl(p('jour=2026-12-01&import=lot-1'))).toEqual({ debut: '2026-12-01', fin: '2026-12-01', importId: 'lot-1' });
  });

  it('écrit un paramètre, le retire quand il est vide et revient à la première page', () => {
    const suivant = avecParametres(p('statut=brouillon&offset=50'), { operateur: ['WU', 'MG'], statut: null });
    expect(suivant.toString()).toBe('operateur=WU%2CMG');
    expect(offsetDepuisUrl(p('offset=25'))).toBe(25);
    expect(offsetDepuisUrl(p('offset=-3'))).toBe(0);
  });

  it('matérialise `jour` en debut/fin avant d’en modifier un', () => {
    const suivant = avecParametres(p('jour=2026-12-01'), { fin: '2026-12-05' });
    expect(suivant.get('debut')).toBe('2026-12-01');
    expect(suivant.get('fin')).toBe('2026-12-05');
    expect(suivant.has('jour')).toBe(false);
  });
});
