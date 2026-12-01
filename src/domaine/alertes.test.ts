import { describe, expect, it } from 'vitest';
import { fabriquerDepot, fabriquerJournee, fabriquerOperation, parametres } from '@/test/fabriques';
import { detecterAlertes, type ContexteAlertes } from './alertes';
import { figerCloture } from './calculs/journee';
import type { ImportLot } from './types';

const maintenant = new Date('2026-12-01T15:00:00.000Z'); // mardi 1er décembre 2026, 16h à Paris

function contexte(partiel: Partial<ContexteAlertes> = {}): ContexteAlertes {
  return {
    maintenant,
    parametres: parametres({ derniereSauvegardeLe: '2026-11-30T10:00:00.000Z' }),
    operations: [],
    depots: [],
    journees: [],
    lotsImport: [],
    ...partiel,
  };
}

const parType = (alertes: ReturnType<typeof detecterAlertes>, type: string) => alertes.filter((a) => a.type === type);

function lot(partiel: Partial<ImportLot>): ImportLot {
  return {
    id: 'lot-1',
    nomFichier: 'wu.csv',
    tailleOctets: 100,
    empreinteFichier: 'a'.repeat(64),
    profilId: null,
    importeLe: '2026-12-01T09:00:00.000Z',
    poste: 'Caisse 1',
    statut: 'valide',
    rapport: { total: 2, importees: 2, ignorees: 0, erreurs: 0, doublons: 0, lignes: [] },
    modifieLe: '2026-12-01T09:00:00.000Z',
    version: 1,
    ...partiel,
  };
}

describe('detecterAlertes', () => {
  it('aucune alerte sur une base vide', () => {
    expect(detecterAlertes(contexte({ parametres: parametres() }))).toEqual([]);
  });

  describe('operation_incoherente', () => {
    it('montant inhabituel, date future, frais > montant, devise non gérée (raisons regroupées)', () => {
      const grosse = fabriquerOperation({ id: 'g', dateHeure: '2026-12-01T10:00:00.000Z', montantCentimes: 300_001 });
      const future = fabriquerOperation({ id: 'f', dateHeure: '2026-12-01T15:30:00.000Z' });
      const multiple = fabriquerOperation({
        id: 'm',
        dateHeure: '2026-12-01T09:00:00.000Z',
        montantCentimes: 1_000,
        fraisCentimes: 1_500,
        devise: 'USD',
      });
      const alertes = parType(detecterAlertes(contexte({ operations: [grosse, future, multiple] })), 'operation_incoherente');
      expect(alertes).toHaveLength(3);
      const parId = Object.fromEntries(alertes.map((a) => [a.id, a]));
      expect(parId['operation_incoherente:g']).toMatchObject({ niveau: 'attention', lien: '/operations/g', entiteIds: ['g'] });
      expect(parId['operation_incoherente:g']!.message).toMatch(/inhabituel/);
      expect(parId['operation_incoherente:f']!.message).toMatch(/futur/);
      expect(parId['operation_incoherente:m']!.message).toMatch(/frais supérieurs au montant/);
      expect(parId['operation_incoherente:m']!.message).toMatch(/devise USD/);
    });

    it('montant nul ou négatif : critique', () => {
      const op = { ...fabriquerOperation({ id: 'z' }), montantCentimes: 0 };
      const [a] = parType(detecterAlertes(contexte({ operations: [op] })), 'operation_incoherente');
      expect(a?.niveau).toBe('critique');
    });

    it('regroupe les brouillons de plus de 24 h en une seule alerte', () => {
      const vieux1 = fabriquerOperation({ statut: 'brouillon', creeLe: '2026-11-29T10:00:00.000Z', dateHeure: '2026-11-29T10:00:00.000Z' });
      const vieux2 = fabriquerOperation({ statut: 'brouillon', creeLe: '2026-11-30T14:00:00.000Z', dateHeure: '2026-11-30T14:00:00.000Z' });
      const recent = fabriquerOperation({ statut: 'brouillon', creeLe: '2026-12-01T10:00:00.000Z' });
      const alertes = parType(detecterAlertes(contexte({ operations: [vieux1, vieux2, recent] })), 'operation_incoherente');
      expect(alertes).toEqual([
        expect.objectContaining({
          id: 'operation_incoherente:brouillons',
          niveau: 'attention',
          lien: '/operations?statut=brouillon',
          entiteIds: [vieux1.id, vieux2.id],
        }),
      ]);
      expect(alertes[0]!.message).toMatch(/2 opérations en brouillon depuis plus de 24 h/);
    });

    it('ignore les opérations supprimées et annulées', () => {
      const ops = [
        fabriquerOperation({ montantCentimes: 900_000, supprimeLe: '2026-12-01T11:00:00.000Z' }),
        fabriquerOperation({ montantCentimes: 900_000, statut: 'annulee', motifAnnulation: 'x' }),
      ];
      expect(parType(detecterAlertes(contexte({ operations: ops })), 'operation_incoherente')).toEqual([]);
    });
  });

  describe('solde_negatif', () => {
    it('alerte si balance < \u2212seuil (strictement)', () => {
      const ops = [
        fabriquerOperation({ operateur: 'RIA', type: 'RECEPTION', montantCentimes: 150_000 }),
        fabriquerOperation({ operateur: 'MG', type: 'RECEPTION', montantCentimes: 100_000 }),
      ];
      const alertes = parType(detecterAlertes(contexte({ operations: ops })), 'solde_negatif');
      expect(alertes).toHaveLength(1);
      expect(alertes[0]).toMatchObject({ id: 'solde_negatif:RIA', niveau: 'attention', lien: '/balances' });
      expect(alertes[0]!.message).toMatch(/RIA/);
    });
  });

  describe('ecart_rapprochement', () => {
    it('alerte critique par journée dont un écart dépasse la tolérance', () => {
      const ops = [fabriquerOperation({ operateur: 'WU', dateHeure: '2026-11-30T10:00:00.000Z', montantCentimes: 10_000 })];
      const journees = [
        fabriquerJournee({ jour: '2026-11-30', statut: 'cloturee', balancesConstatees: { WU: 10_500 } }),
        fabriquerJournee({ jour: '2026-11-29', statut: 'cloturee', balancesConstatees: { WU: 50 } }),
      ];
      const alertes = parType(detecterAlertes(contexte({ operations: ops, journees })), 'ecart_rapprochement');
      expect(alertes).toEqual([
        expect.objectContaining({ id: 'ecart_rapprochement:2026-11-30', niveau: 'critique', lien: '/journee/2026-11-30' }),
      ]);
      expect(alertes[0]!.message).toMatch(/Western Union/);
    });
  });

  describe('import_erreurs', () => {
    it('lot avec erreurs ou resté en brouillon ; lots annulés ignorés', () => {
      const lots = [
        lot({ id: 'a', rapport: { total: 3, importees: 1, ignorees: 0, erreurs: 2, doublons: 0, lignes: [] } }),
        lot({ id: 'b', statut: 'brouillon', nomFichier: 'ria.csv' }),
        lot({ id: 'c', statut: 'annule', rapport: { total: 1, importees: 0, ignorees: 0, erreurs: 1, doublons: 0, lignes: [] } }),
        lot({ id: 'd' }),
      ];
      const alertes = parType(detecterAlertes(contexte({ lotsImport: lots })), 'import_erreurs');
      expect(alertes.map((a) => a.id).sort()).toEqual(['import_erreurs:a', 'import_erreurs:b']);
      expect(alertes.find((a) => a.id === 'import_erreurs:a')!.message).toMatch(/2 lignes en erreur/);
      expect(alertes.find((a) => a.id === 'import_erreurs:b')!.message).toMatch(/brouillon/);
    });
  });

  describe('doublon_potentiel', () => {
    it('doublon fort critique, probable en attention', () => {
      const ops = [
        fabriquerOperation({ id: 'a', mtcn: '111', dateHeure: '2026-11-30T09:00:00.000Z', montantCentimes: 100 }),
        fabriquerOperation({ id: 'b', mtcn: '111', dateHeure: '2026-11-30T12:00:00.000Z', montantCentimes: 200 }),
        fabriquerOperation({ id: 'c', dateHeure: '2026-11-30T13:00:00.000Z', montantCentimes: 5_000 }),
        fabriquerOperation({ id: 'd', dateHeure: '2026-11-30T13:05:00.000Z', montantCentimes: 5_000 }),
      ];
      const alertes = parType(detecterAlertes(contexte({ operations: ops })), 'doublon_potentiel');
      expect(alertes).toEqual([
        expect.objectContaining({ id: 'doublon_potentiel:a:b', niveau: 'critique', entiteIds: ['a', 'b'], lien: '/operations/a' }),
        expect.objectContaining({ id: 'doublon_potentiel:c:d', niveau: 'attention', entiteIds: ['c', 'd'] }),
      ]);
    });
  });

  describe('journee_non_cloturee', () => {
    it('une alerte regroupant les journées passées avec opérations non clôturées', () => {
      const ops = [
        fabriquerOperation({ dateHeure: '2026-11-28T10:00:00.000Z' }),
        fabriquerOperation({ dateHeure: '2026-11-30T10:00:00.000Z' }),
        fabriquerOperation({ dateHeure: '2026-11-27T10:00:00.000Z' }),
        fabriquerOperation({ dateHeure: '2026-12-01T10:00:00.000Z' }), // aujourd'hui : pas d'alerte
      ];
      const journees = [fabriquerJournee({ jour: '2026-11-27', statut: 'cloturee' })];
      const alertes = parType(detecterAlertes(contexte({ operations: ops, journees })), 'journee_non_cloturee');
      expect(alertes).toEqual([
        expect.objectContaining({
          id: 'journee_non_cloturee',
          niveau: 'info',
          lien: '/journee/2026-11-28',
          entiteIds: ['2026-11-28', '2026-11-30'],
        }),
      ]);
      expect(alertes[0]!.message).toMatch(/2 journées passées/);
    });

    it('message au singulier', () => {
      const ops = [fabriquerOperation({ dateHeure: '2026-11-30T10:00:00.000Z' })];
      const [a] = parType(detecterAlertes(contexte({ operations: ops })), 'journee_non_cloturee');
      expect(a!.message).toMatch(/journée du 30\/11\/2026 n’est pas clôturée/);
    });
  });

  describe('sauvegarde_ancienne', () => {
    it('aucune sauvegarde alors que des données existent', () => {
      const ops = [fabriquerOperation({ dateHeure: '2026-12-01T10:00:00.000Z' })];
      const [a] = parType(detecterAlertes(contexte({ operations: ops, parametres: parametres() })), 'sauvegarde_ancienne');
      expect(a).toMatchObject({ id: 'sauvegarde_ancienne', niveau: 'attention', lien: '/parametres' });
      expect(a!.message).toMatch(/Aucune sauvegarde/);
    });

    it('dernière sauvegarde trop ancienne', () => {
      const p = parametres({ derniereSauvegardeLe: '2026-11-20T10:00:00.000Z' });
      const [a] = parType(detecterAlertes(contexte({ parametres: p })), 'sauvegarde_ancienne');
      expect(a!.message).toMatch(/11 jours/);
    });

    it('sauvegarde récente : pas d’alerte', () => {
      const ops = [fabriquerOperation({ dateHeure: '2026-12-01T10:00:00.000Z' })];
      expect(parType(detecterAlertes(contexte({ operations: ops })), 'sauvegarde_ancienne')).toEqual([]);
    });
  });

  it('trie par gravité (critique, attention, info)', () => {
    const ops = [
      fabriquerOperation({ id: 'a', mtcn: '1', dateHeure: '2026-11-30T09:00:00.000Z' }),
      fabriquerOperation({ id: 'b', mtcn: '1', dateHeure: '2026-11-30T19:00:00.000Z', montantCentimes: 400_000 }),
    ];
    const niveaux = detecterAlertes(contexte({ operations: ops, depots: [fabriquerDepot()] })).map((a) => a.niveau);
    expect(niveaux).toEqual([...niveaux].sort((x, y) => ['critique', 'attention', 'info'].indexOf(x) - ['critique', 'attention', 'info'].indexOf(y)));
    expect(niveaux[0]).toBe('critique');
    expect(niveaux.at(-1)).toBe('info');
  });
});

describe('journées clôturées modifiées depuis leur clôture (revue #8)', () => {
  const p = parametres({ derniereSauvegardeLe: '2026-11-30T10:00:00.000Z' });
  const ops = [fabriquerOperation({ operateur: 'WU', dateHeure: '2026-11-28T10:00:00.000Z', montantCentimes: 10_000 })];
  const journeeCloturee = () =>
    fabriquerJournee({
      jour: '2026-11-28',
      statut: 'cloturee',
      balancesConstatees: { WU: 10_000 },
      figee: figerCloture('2026-11-28', ops, [], p, '2026-11-28T20:00:00.000Z'),
    });

  it('aucune alerte tant que le recalcul égale les montants figés', () => {
    const alertes = detecterAlertes(contexte({ parametres: p, operations: ops, journees: [journeeCloturee()] }));
    expect(parType(alertes, 'cloture_modifiee')).toEqual([]);
    expect(parType(alertes, 'ecart_rapprochement')).toEqual([]);
  });

  it('écriture antérieure : alerte « attention » vers la journée, et pas d’écart de rapprochement', () => {
    const ajout = fabriquerOperation({ operateur: 'WU', dateHeure: '2026-11-27T10:00:00.000Z', montantCentimes: 10_000 });
    const alertes = detecterAlertes(contexte({ parametres: p, operations: [...ops, ajout], journees: [journeeCloturee()] }));
    expect(parType(alertes, 'ecart_rapprochement')).toEqual([]);
    const [alerte] = parType(alertes, 'cloture_modifiee');
    expect(alerte).toMatchObject({ niveau: 'attention', lien: '/journee/2026-11-28', entiteIds: ['2026-11-28'] });
    expect(alerte!.message.replace(/[\u202f\u00a0]/g, ' ')).toMatch(/28\/11\/2026.*\+100,00 €.*Western Union/);
  });

  it('les écarts de rapprochement d’une journée figée se mesurent sur la clôture figée', () => {
    const journee = { ...journeeCloturee(), balancesConstatees: { WU: 8_000 } };
    const ajout = fabriquerOperation({ operateur: 'WU', dateHeure: '2026-11-27T10:00:00.000Z', montantCentimes: 10_000 });
    const alertes = detecterAlertes(contexte({ parametres: p, operations: [...ops, ajout], journees: [journee] }));
    // −20 € par rapport à la clôture figée (et non −120 € par rapport au recalcul).
    expect(parType(alertes, 'ecart_rapprochement')[0]!.message.replace(/[\u202f\u00a0]/g, ' ')).toMatch(/Western Union -20,00 €/);
  });

  it('un paramètre de calcul modifié sans effet chiffré ne produit pas d’alerte (revue K, défaut n° 5)', () => {
    const autres = { ...p, fraisDansBalance: { ...p.fraisDansBalance, MG: 'frais' as const } };
    const alertes = detecterAlertes(contexte({ parametres: autres, operations: ops, journees: [journeeCloturee()] }));
    expect(parType(alertes, 'cloture_modifiee')).toEqual([]);
  });

  it('une ouverture modifiée produit l’alerte, même si la clôture calculée est inchangée (défaut n° 5)', () => {
    const avecFrais = [fabriquerOperation({ operateur: 'WU', dateHeure: '2026-11-28T10:00:00.000Z', montantCentimes: 10_000, fraisCentimes: 500 })];
    const journee = fabriquerJournee({
      jour: '2026-11-28',
      statut: 'cloturee',
      balancesConstatees: {},
      figee: figerCloture('2026-11-28', avecFrais, [], p, '2026-11-28T20:00:00.000Z'),
    });
    // −5 € la veille (réception), +5 € de frais WU désormais intégrés le jour même.
    const reception = fabriquerOperation({ operateur: 'WU', type: 'RECEPTION', dateHeure: '2026-11-27T10:00:00.000Z', montantCentimes: 500 });
    const autres = { ...p, fraisDansBalance: { ...p.fraisDansBalance, WU: 'frais' as const } };
    const [alerte] = parType(detecterAlertes(contexte({ parametres: autres, operations: [...avecFrais, reception], journees: [journee] })), 'cloture_modifiee');
    expect(alerte).toMatchObject({ niveau: 'attention', lien: '/journee/2026-11-28' });
    expect(alerte!.message.replace(/[\u202f\u00a0]/g, ' ')).toMatch(/ouverture/);
  });

  it('regroupe en une seule alerte au-delà de 3 journées touchées', () => {
    const jours = ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27'];
    const journees = jours.map((jour) =>
      fabriquerJournee({ jour, statut: 'cloturee', balancesConstatees: {}, figee: figerCloture(jour, ops, [], p, `${jour}T20:00:00.000Z`) }),
    );
    const ajout = fabriquerOperation({ operateur: 'MG', dateHeure: '2026-11-20T10:00:00.000Z', montantCentimes: 500 });
    const alertes = parType(detecterAlertes(contexte({ parametres: p, operations: [...ops, ajout], journees })), 'cloture_modifiee');
    expect(alertes).toHaveLength(1);
    expect(alertes[0]).toMatchObject({ lien: '/journee/2026-11-24', entiteIds: jours });
    expect(alertes[0]!.message).toMatch(/4 journées clôturées/);
  });
});

describe('doublons marqués à l’import (suite D-17)', () => {
  it('une opération marquée doublonPotentielDe produit une alerte doublon_potentiel même hors fenêtre', () => {
    const original = fabriquerOperation({ operateur: 'WU', dateHeure: '2026-11-25T10:00:00.000Z', montantCentimes: 10_000 });
    const marquee = fabriquerOperation({ operateur: 'WU', dateHeure: '2026-11-28T10:00:00.000Z', montantCentimes: 10_000, statut: 'brouillon', doublonPotentielDe: original.id });
    const alertes = parType(detecterAlertes(contexte({ operations: [original, marquee] })), 'doublon_potentiel');
    expect(alertes).toHaveLength(1);
    expect(alertes[0]).toMatchObject({ niveau: 'attention', lien: `/operations/${marquee.id}`, entiteIds: [marquee.id, original.id] });
    expect(alertes[0]!.message).toMatch(/marquée à l’import/);
  });

  it('pas d’alerte si l’opération répétée est annulée ou à la corbeille, ni en double avec une paire déjà détectée', () => {
    const original = fabriquerOperation({ operateur: 'WU', dateHeure: '2026-11-28T10:00:00.000Z', montantCentimes: 10_000, statut: 'annulee', motifAnnulation: 'erreur' });
    const marquee = fabriquerOperation({ operateur: 'WU', dateHeure: '2026-11-28T10:02:00.000Z', montantCentimes: 10_000, doublonPotentielDe: original.id });
    expect(parType(detecterAlertes(contexte({ operations: [original, marquee] })), 'doublon_potentiel')).toEqual([]);

    const valide = { ...original, statut: 'validee' as const, motifAnnulation: undefined };
    expect(parType(detecterAlertes(contexte({ operations: [valide, marquee] })), 'doublon_potentiel')).toHaveLength(1);
  });
});
