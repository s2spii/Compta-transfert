import { describe, expect, it } from 'vitest';
import { BOM, formaterCellule, genererBlobCsv, genererCsv, protegerFormule, type ColonneExport } from './csv';

interface Ligne {
  libelle: string | null;
  montant: number;
  date: string;
  jour: string;
  nombre: number;
}

const colonnes: ColonneExport<Ligne>[] = [
  { entete: 'Libellé', valeur: (l) => l.libelle },
  { entete: 'Montant (€)', type: 'montant', valeur: (l) => l.montant },
  { entete: 'Date et heure', type: 'dateHeure', valeur: (l) => l.date },
  { entete: 'Jour', type: 'jour', valeur: (l) => l.jour },
  { entete: 'Nombre', type: 'nombre', valeur: (l) => l.nombre },
];

const ligne: Ligne = { libelle: 'Envoi', montant: 123456, date: '2026-12-01T13:05:00.000Z', jour: '2026-12-01', nombre: 3 };

describe('genererCsv (D-10)', () => {
  it('BOM UTF-8, séparateur ;, CRLF, en-têtes français', () => {
    const csv = genererCsv(colonnes, [ligne]);
    expect(csv.startsWith(BOM)).toBe(true);
    expect(csv.slice(1).split('\r\n')).toEqual([
      'Libellé;Montant (€);Date et heure;Jour;Nombre',
      'Envoi;1234,56;01/12/2026 14:05;01/12/2026;3',
    ]);
  });

  it('montants négatifs non préfixés (valeur numérique)', () => {
    const csv = genererCsv(colonnes, [{ ...ligne, montant: -500 }]);
    expect(csv).toContain(';-5,00;');
  });

  it('cellules vides pour null / undefined', () => {
    const csv = genererCsv(colonnes, [{ ...ligne, libelle: null }]);
    expect(csv.split('\r\n')[1]!.startsWith(';1234,56')).toBe(true);
  });

  it('met entre guillemets les cellules contenant ; " ou un saut de ligne', () => {
    const csv = genererCsv([{ entete: 'T', valeur: (x: string) => x }], ['a;b', 'il a dit "oui"', 'ligne 1\nligne 2']);
    expect(csv.slice(1).split('\r\n').slice(1)).toEqual(['"a;b"', '"il a dit ""oui"""', '"ligne 1\nligne 2"']);
  });

  it('peut omettre le BOM', () => {
    expect(genererCsv(colonnes, [], { bom: false })).toBe('Libellé;Montant (€);Date et heure;Jour;Nombre');
  });

  it('genererBlobCsv produit un Blob text/csv UTF-8', async () => {
    const blob = genererBlobCsv(colonnes, [ligne]);
    expect(blob.type).toBe('text/csv;charset=utf-8');
    const octets = new Uint8Array(await blob.arrayBuffer());
    expect([...octets.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });
});

describe('protection contre l’injection de formules', () => {
  it.each([
    ['=SOMME(A1:A2)', "'=SOMME(A1:A2)"],
    ['+33 6 12 34 56 78', "'+33 6 12 34 56 78"],
    ['-x', "'-x"],
    ['@cmd', "'@cmd"],
    ['\tabc', "'\tabc"],
    ['\rabc', "'\rabc"],
    ['normal', 'normal'],
    ['', ''],
  ])('« %s » → « %s »', (entree, sortie) => {
    expect(protegerFormule(entree)).toBe(sortie);
  });

  it('s’applique aux cellules texte du CSV', () => {
    const csv = genererCsv([{ entete: 'Client', valeur: (x: string) => x }], ['=HYPERLINK("x")']);
    expect(csv.split('\r\n')[1]).toBe('"\'=HYPERLINK(""x"")"');
  });
});

describe('formaterCellule', () => {
  it('format CSV', () => {
    expect(formaterCellule(5, 'montant', 'csv')).toBe('0,05');
    expect(formaterCellule('2026-12-01T13:05:00.000Z', 'dateHeure', 'csv')).toBe('01/12/2026 14:05');
    expect(formaterCellule(undefined, 'texte', 'csv')).toBe('');
  });

  it('format PDF lisible et compatible WinAnsi (espaces normales)', () => {
    expect(formaterCellule(123456, 'montant', 'pdf')).toBe('1 234,56 €');
    expect(formaterCellule(-123456, 'montant', 'pdf')).toBe('-1 234,56 €');
    expect(formaterCellule('a\u202fb\u2212c', 'texte', 'pdf')).toBe('a b-c');
    expect(formaterCellule(7, 'nombre', 'pdf')).toBe('7');
    expect(formaterCellule('2026-12-01', 'jour', 'pdf')).toBe('01/12/2026');
  });
});
