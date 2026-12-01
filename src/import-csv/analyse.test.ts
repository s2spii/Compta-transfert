import { describe, expect, it } from 'vitest';
import { parametresParDefaut } from '@/domaine/parametres';
import { fabriquerOperation } from '@/test/fabriques';
import { analyserLignes, joursDesLignes, preparerLignes, type OptionsEvaluation } from './analyse';
import { analyserCsv, type TableauCsv } from './lecture/parseur';
import { indicesPourConfiguration } from './mapping';
import type { ConfigurationImport } from './types';

const configuration: ConfigurationImport = {
  operateur: 'WU',
  encodage: 'auto',
  separateur: 'auto',
  lignesAIgnorer: 0,
  aEntete: true,
  mapping: { dateHeure: 'Date', type: 'Type', montant: 'Montant', mtcn: 'MTCN' },
  formatDate: 'dd/MM/yyyy HH:mm',
  separateurDecimal: 'auto',
  valeursType: { ENVOI: ['Envoi'], RECEPTION: ['Paiement'] },
  typeSelonSigne: false,
  valeursParDefaut: {},
};

function tableau(lignes: string[][]): TableauCsv {
  return {
    entetes: ['Date', 'Type', 'Montant', 'MTCN'],
    nombreColonnes: 4,
    numeroEntete: 1,
    lignesVidesIgnorees: 0,
    erreurs: [],
    avertissements: [],
    lignes: lignes.map((cellules, i) => ({ numero: i + 2, cellules })),
  };
}

const evaluation = (modifs: Partial<OptionsEvaluation> = {}): OptionsEvaluation => ({
  maintenant: new Date('2026-12-01T12:00:00Z'),
  parametres: parametresParDefaut(),
  joursClotures: new Set(),
  operationsExistantes: [],
  ...modifs,
});

const indices = { dateHeure: 0, type: 1, montant: 2, mtcn: 3 };

describe('indicesPourConfiguration', () => {
  it('résout le mapping du profil et complète les colonnes introuvables par la suggestion', () => {
    const r = indicesPourConfiguration({ ...configuration, mapping: { dateHeure: 'Date', montant: 'Montant (EUR)' } }, ['Date', 'Montant']);
    expect(r.indices).toEqual({ dateHeure: 0, montant: 1 });
    expect(r.introuvables).toEqual([{ champ: 'montant', colonne: 'Montant (EUR)' }]);
  });

  it('sans mapping, utilise entièrement la suggestion', () => {
    expect(indicesPourConfiguration({ ...configuration, mapping: {} }, ['Date', 'Montant']).indices).toEqual({ date: 0, montant: 1 });
  });
});

describe('preparerLignes', () => {
  it('extrait, convertit et applique les corrections demandées', async () => {
    const lignes = await preparerLignes(tableau([['30/11/2026 10:00', 'Envoi', '-50,00', 'A1']]), configuration, indices, {
      corrections: { 2: { type: 'RECEPTION', montantCentimes: 5_000 } },
    });
    expect(lignes[0]).toMatchObject({ numero: 2, convertie: { type: 'RECEPTION', montantCentimes: 5_000, operateur: 'WU' }, corrigee: true });
    expect(joursDesLignes(lignes)).toEqual(['2026-11-30']);
  });

  it('déduit le séparateur décimal de toute la colonne (revue #4)', async () => {
    const lignes = await preparerLignes(
      tableau([
        ['30/11/2026 10:00', 'Envoi', '250.00', 'A1'],
        ['30/11/2026 10:05', 'Envoi', '1,500', 'A2'],
        ['30/11/2026 10:10', 'Envoi', '1.5', 'A3'],
      ]),
      configuration,
      indices,
    );
    // Le point est décimal dans cette colonne : « 1,500 » = 1 500 € (et non 1,50 €).
    expect(lignes.map((l) => l.convertie.montantCentimes)).toEqual([25_000, 150_000, 150]);
  });

  it('met en erreur les montants ambigus d’une colonne sans indice, avec une correction (revue #4)', async () => {
    const analyse = await analyserLignes(
      tableau([
        ['30/11/2026 10:00', 'Envoi', '1,500', 'A1'],
        ['30/11/2026 10:05', 'Envoi', '150', 'A2'],
      ]),
      configuration,
      indices,
      evaluation(),
    );
    expect(analyse.lignes.map((l) => l.statut)).toEqual(['erreur', 'ok']);
    expect(analyse.lignes[0]?.problemes[0]?.code).toBe('montant_valide');
    expect(analyse.lignes[0]?.problemes[0]?.correction?.libelle).toMatch(/Précisez le séparateur décimal du profil/);
  });

  it('une correction efface l’erreur de conversion du champ corrigé', async () => {
    const lignes = await preparerLignes(tableau([['hier', 'Envoi', '50,00', 'A1']]), configuration, indices, {
      corrections: { 2: { dateHeure: '2026-11-30T09:00:00.000Z' } },
    });
    expect(lignes[0]?.erreurs).toEqual({});
  });
});

describe('analyserLignes', () => {
  it('classe les lignes : OK, avertissement, erreur, ignorée, doublon ; produit le rapport', async () => {
    const t = tableau([
      ['30/11/2026 10:00', 'Envoi', '150,00', 'A1'], // 2 OK
      ['30/11/2026 10:30', 'Envoi', '4 000,00', 'A2'], // 3 montant inhabituel
      ['32/11/2026 10:00', 'Envoi', '10,00', 'A3'], // 4 date illisible
      ['', '', '', ''], // 5 vide (colonnes choisies)
      ['30/11/2026 11:00', 'Envoi', '20,00', 'B9'], // 6 doublon fort (base)
      ['30/11/2026 12:00', 'Paiement', '30,00', 'A1'], // 7 doublon fort (fichier, ligne 2)
    ]);
    const existante = fabriquerOperation({ mtcn: 'B9', dateHeure: '2026-11-29T10:00:00.000Z' });
    const analyse = await analyserLignes(t, configuration, indices, evaluation({ operationsExistantes: [existante] }));
    expect(analyse.lignes.map((l) => [l.numero, l.statut, l.aImporter])).toEqual([
      [2, 'ok', true],
      [3, 'avertissement', true],
      [4, 'erreur', false],
      [5, 'ignoree', false],
      [6, 'doublon', false],
      [7, 'doublon', false],
    ]);
    expect(analyse.resume).toEqual({ total: 6, aImporter: 2, ok: 1, avertissements: 1, erreurs: 1, doublons: 2, doublonsProbables: 0, ignorees: 1, forcees: 0 });
    expect(analyse.rapport).toMatchObject({ total: 6, importees: 2, ignorees: 1, erreurs: 1, doublons: 2 });
    expect(analyse.rapport.lignes.map((l) => l.statut)).toEqual(['importee', 'importee', 'erreur', 'ignoree', 'doublon', 'doublon']);
    expect(analyse.rapport.lignes[2]?.messages[0]).toMatch(/^Date illisible/);
    expect(analyse.rapport.lignes[2]?.correction).toMatch(/format de date/);
    expect(analyse.lignes[0]?.saisie).toEqual({
      dateHeure: new Date(2026, 10, 30, 10, 0).toISOString(),
      operateur: 'WU',
      type: 'ENVOI',
      montantCentimes: 15_000,
      mtcn: 'A1',
      statut: 'brouillon',
      ligneImport: 2,
    });
  });

  it('un doublon fort forcé est importé avec un avertissement', async () => {
    const t = tableau([
      ['30/11/2026 10:00', 'Envoi', '150,00', 'A1'],
      ['30/11/2026 10:00', 'Envoi', '150,00', 'A1'],
    ]);
    const analyse = await analyserLignes(t, configuration, indices, evaluation({ forcerLignes: new Set([3]) }));
    expect(analyse.lignes[1]).toMatchObject({ statut: 'avertissement', aImporter: true, forcee: true });
    expect(analyse.lignes[1]?.problemes.at(-1)?.message).toMatch(/importée quand même à votre demande/);
    expect(analyse.resume).toMatchObject({ aImporter: 2, doublons: 0, forcees: 1 });
  });

  it('une transaction annulée est ignorée par défaut, et importée si l’utilisateur la force (revue #6)', async () => {
    const t: TableauCsv = {
      ...tableau([]),
      entetes: ['Date', 'Type', 'Montant', 'MTCN', 'Statut'],
      nombreColonnes: 5,
      lignes: [
        { numero: 2, cellules: ['30/11/2026 10:00', 'Envoi', '150,00', 'A1', 'Payé'] },
        { numero: 3, cellules: ['30/11/2026 10:30', 'Envoi', '80,00', 'A2', 'Annulé'] },
      ],
    };
    const avecStatut = { ...indices, statut: 4 };
    const analyse = await analyserLignes(t, configuration, avecStatut, evaluation());
    expect(analyse.lignes.map((l) => [l.statut, l.aImporter])).toEqual([
      ['ok', true],
      ['ignoree', false],
    ]);
    expect(analyse.lignes[1]?.problemes[0]?.code).toBe('transaction_annulee');

    const forcee = await analyserLignes(t, configuration, avecStatut, evaluation({ forcerLignes: new Set([3]) }));
    expect(forcee.lignes[1]).toMatchObject({ statut: 'avertissement', aImporter: true, forcee: true });
    expect(forcee.lignes[1]?.problemes[0]?.message).toMatch(/importée quand même à votre demande/);
  });

  it('un doublon probable est importé (en brouillon) avec un avertissement', async () => {
    const t = tableau([
      ['30/11/2026 10:00', 'Envoi', '150,00', ''],
      ['30/11/2026 10:04', 'Envoi', '150,00', ''],
    ]);
    const analyse = await analyserLignes(t, configuration, indices, evaluation());
    expect(analyse.lignes[1]).toMatchObject({ statut: 'avertissement', aImporter: true, doublon: { niveau: 'probable', source: 'fichier' } });
    expect(analyse.resume.doublonsProbables).toBe(1);
  });

  it('une ligne d’une journée clôturée est en erreur', async () => {
    const analyse = await analyserLignes(tableau([['30/11/2026 10:00', 'Envoi', '150,00', 'A1']]), configuration, indices, evaluation({ joursClotures: new Set(['2026-11-30']) }));
    expect(analyse.lignes[0]).toMatchObject({ statut: 'erreur', aImporter: false });
  });

  it('les règles désactivées ne sont pas appliquées', async () => {
    const analyse = await analyserLignes(tableau([['30/11/2026 10:30', 'Envoi', '4 000,00', 'A2']]), configuration, indices, evaluation({ activation: { montant_inhabituel: false } }));
    expect(analyse.lignes[0]?.statut).toBe('ok');
  });

  it('signale les champs indispensables sans colonne', async () => {
    const analyse = await analyserLignes(tableau([['30/11/2026 10:00', 'Envoi', '150,00', 'A1']]), { ...configuration, operateur: null }, { montant: 2 }, evaluation());
    expect(analyse.problemesGeneraux).toEqual([
      'Aucune colonne de date n’est choisie.',
      'Aucun type d’opération : choisissez sa colonne, une valeur par défaut, ou « montant négatif = réception ».',
      'Aucun opérateur : choisissez-en un pour tout le fichier, ou la colonne qui l’indique.',
    ]);
  });

  it('un guillemet non refermé bloque l’import et la ligne fautive est en erreur (revue #2)', async () => {
    const texte = 'Date;Type;Montant;MTCN\n30/11/2026 10:00;Envoi;100,00;"A1\n30/11/2026 11:00;Envoi;200,00;A2\n30/11/2026 12:00;Envoi;300,00;A3\n';
    const lu = await analyserCsv(texte, { separateur: ';' });
    const analyse = await analyserLignes(lu, configuration, indices, evaluation());
    expect(analyse.problemesGeneraux).toEqual([expect.stringMatching(/^Guillemet non refermé à la ligne 2 du fichier/)]);
    expect(analyse.lignes).toHaveLength(1);
    expect(analyse.lignes[0]).toMatchObject({ statut: 'erreur', aImporter: false });
    expect(analyse.lignes[0]?.problemes.map((p) => p.code)).toContain('saut_de_ligne');
  });

  it('tient 10 000 lignes en rendant la main', async () => {
    const lignes = Array.from({ length: 10_000 }, (_, i) => [`30/11/2026 ${String(8 + (i % 10)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`, 'Envoi', `${10 + i},00`, `M${i}`]);
    const progression: number[] = [];
    const analyse = await analyserLignes(tableau(lignes), configuration, indices, evaluation({ surProgression: (a) => progression.push(a) }));
    expect(analyse.resume.total).toBe(10_000);
    expect(analyse.resume.erreurs).toBe(0);
    expect(progression.length).toBeGreaterThan(2);
    expect(progression.at(-1)).toBe(1);
  });
});
