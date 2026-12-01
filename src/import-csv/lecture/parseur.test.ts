import { describe, expect, it } from 'vitest';
import { analyserCsv, normaliserEntetes } from './parseur';

describe('normaliserEntetes', () => {
  it('nettoie, nomme les colonnes vides et rend les doublons uniques', () => {
    expect(normaliserEntetes(['\ufeff Date ', 'Montant', '', 'Montant', '  Frais   client '])).toEqual([
      'Date',
      'Montant',
      'Colonne 3',
      'Montant (2)',
      'Frais client',
    ]);
  });
});

describe('analyserCsv', () => {
  it('lit l’en-tête et les lignes avec leur numéro dans le fichier', async () => {
    const t = await analyserCsv('Date;Montant\r\n01/12/2026;150,00\r\n02/12/2026;80,00\r\n', { separateur: ';' });
    expect(t.entetes).toEqual(['Date', 'Montant']);
    expect(t.nombreColonnes).toBe(2);
    expect(t.numeroEntete).toBe(1);
    expect(t.lignes).toEqual([
      { numero: 2, cellules: ['01/12/2026', '150,00'] },
      { numero: 3, cellules: ['02/12/2026', '80,00'] },
    ]);
  });

  it('ignore les lignes de tête demandées et numérote en conséquence', async () => {
    const t = await analyserCsv('Relevé agence\nExport du 01/12\nDate;Montant\n01/12/2026;150,00\n', { separateur: ';', lignesAIgnorer: 2 });
    expect(t.entetes).toEqual(['Date', 'Montant']);
    expect(t.numeroEntete).toBe(3);
    expect(t.lignes).toEqual([{ numero: 4, cellules: ['01/12/2026', '150,00'] }]);
  });

  it('sans en-tête : colonnes nommées « Colonne n », toutes les lignes sont des données', async () => {
    const t = await analyserCsv('01/12/2026;150,00\n02/12/2026;80,00', { separateur: ';', aEntete: false });
    expect(t.entetes).toEqual(['Colonne 1', 'Colonne 2']);
    expect(t.numeroEntete).toBeNull();
    expect(t.lignes.map((l) => l.numero)).toEqual([1, 2]);
  });

  it('ignore et compte les lignes vides (y compris « ;;; »)', async () => {
    const t = await analyserCsv('Date;Montant\n\n01/12/2026;150,00\n;\n   \n02/12/2026;80,00\n', { separateur: ';' });
    expect(t.lignes.map((l) => l.numero)).toEqual([3, 6]);
    expect(t.lignesVidesIgnorees).toBe(3);
  });

  it('garde les sauts de ligne entre guillemets et décale la numérotation', async () => {
    const t = await analyserCsv('Date;Commentaire\n01/12/2026;"ligne 1\nligne 2"\n02/12/2026;ok\n', { separateur: ';' });
    expect(t.lignes).toEqual([
      { numero: 2, cellules: ['01/12/2026', 'ligne 1\nligne 2'] },
      { numero: 4, cellules: ['02/12/2026', 'ok'] },
    ]);
  });

  it('nomme les colonnes surnuméraires (plus de cellules que d’en-têtes)', async () => {
    const t = await analyserCsv('Date;Montant\n01/12/2026;150,00;extra\n', { separateur: ';' });
    expect(t.entetes).toEqual(['Date', 'Montant', 'Colonne 3']);
    expect(t.nombreColonnes).toBe(2);
  });

  it('un guillemet non refermé est une ERREUR bloquante qui donne la ligne (revue #2)', async () => {
    const texte = 'Date;Opérateur;Type;Montant;Client\n01/12/2026 10:00;WU;Envoi;100,00;"Dupont\n01/12/2026 11:00;WU;Envoi;200,00;Martin\n01/12/2026 12:00;WU;Envoi;300,00;Durand\n';
    const t = await analyserCsv(texte, { separateur: ';' });
    expect(t.erreurs).toEqual([
      'Guillemet non refermé à la ligne 2 du fichier : la suite du fichier (2 lignes) a été lue comme une seule cellule. Corrigez le fichier (ajoutez ou retirez le guillemet), puis déposez-le à nouveau.',
    ]);
  });

  it('un guillemet mal placé est aussi une erreur bloquante (revue #2)', async () => {
    const t = await analyserCsv('Date;Montant\n01/12/2026;150\n02/12/2026;"80"x\n', { separateur: ';' });
    expect(t.erreurs[0]).toMatch(/^Guillemet mal placé à la ligne 3 du fichier/);
  });

  it('des fins de ligne mélangées (CRLF et LF) ne fusionnent pas deux lignes (revue #2)', async () => {
    const t = await analyserCsv('Date;Montant\r\n01/12/2026;150,00\n02/12/2026;80,00\r\n03/12/2026;10,00', { separateur: ';' });
    expect(t.erreurs).toEqual([]);
    expect(t.lignes).toEqual([
      { numero: 2, cellules: ['01/12/2026', '150,00'] },
      { numero: 3, cellules: ['02/12/2026', '80,00'] },
      { numero: 4, cellules: ['03/12/2026', '10,00'] },
    ]);
  });

  it('un texte vide donne un tableau vide', async () => {
    const t = await analyserCsv('', { separateur: ';' });
    expect(t).toMatchObject({ entetes: [], lignes: [], nombreColonnes: 0 });
  });

  it('tient 10 000 lignes et rend la main pendant le traitement', async () => {
    const lignes = Array.from({ length: 10_000 }, (_, i) => `01/12/2026;${i},00;Envoi`);
    let rendus = 0;
    const t = await analyserCsv(`Date;Montant;Type\n${lignes.join('\n')}`, {
      separateur: ';',
      surProgression: () => {
        rendus++;
      },
    });
    expect(t.lignes).toHaveLength(10_000);
    expect(t.lignes.at(-1)).toEqual({ numero: 10_001, cellules: ['01/12/2026', '9999,00', 'Envoi'] });
    expect(rendus).toBeGreaterThan(1);
  });
});
