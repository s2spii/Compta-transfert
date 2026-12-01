import { describe, expect, it } from 'vitest';
import { PARAMETRES_PAR_DEFAUT, fusionnerParametres } from './parametres';
import {
  messagesErreurZod,
  schemaAuditEntree,
  schemaDepot,
  schemaImportLot,
  schemaJournee,
  schemaOperation,
  schemaParametres,
  schemaPieceJointe,
  schemaProfilImport,
} from './schemas';
import type { Depot, Operation, ProfilImport } from './types';

const meta = {
  id: '3f1c2a8e-8d5b-4f7a-9c1e-2b3d4e5f6a7b',
  creeLe: '2026-12-01T09:00:00.000Z',
  modifieLe: '2026-12-01T09:00:00.000Z',
  creePar: 'Caisse 1',
  modifiePar: 'Caisse 1',
  version: 1,
  supprimeLe: null,
  supprimePar: null,
};

const operation: Operation = {
  ...meta,
  dateHeure: '2026-12-01T09:00:00.000Z',
  jour: '2026-12-01',
  operateur: 'WU',
  type: 'ENVOI',
  montantCentimes: 15000,
  devise: 'EUR',
  fraisCentimes: 800,
  commissionCentimes: 0,
  statut: 'validee',
  empreinte: 'WU|ENVOI|15000|2026-12-01|',
  refNormalisee: '',
};

describe('schemaOperation', () => {
  it('accepte une opération valide', () => {
    expect(schemaOperation.parse(operation)).toEqual(operation);
  });

  it('refuse un montant nul, négatif ou fractionnaire', () => {
    expect(schemaOperation.safeParse({ ...operation, montantCentimes: 0 }).success).toBe(false);
    expect(schemaOperation.safeParse({ ...operation, montantCentimes: -5 }).success).toBe(false);
    expect(schemaOperation.safeParse({ ...operation, montantCentimes: 12.5 }).success).toBe(false);
  });

  it('refuse des frais négatifs', () => {
    expect(schemaOperation.safeParse({ ...operation, fraisCentimes: -1 }).success).toBe(false);
  });

  it('exige un motif pour une opération annulée', () => {
    const r = schemaOperation.safeParse({ ...operation, statut: 'annulee' });
    expect(r.success).toBe(false);
    if (!r.success) expect(messagesErreurZod(r.error).join(' ')).toMatch(/motif/i);
    expect(schemaOperation.safeParse({ ...operation, statut: 'annulee', motifAnnulation: 'Erreur de saisie' }).success).toBe(
      true,
    );
  });

  it('refuse un opérateur inconnu et une devise mal formée', () => {
    expect(schemaOperation.safeParse({ ...operation, operateur: 'XX' }).success).toBe(false);
    expect(schemaOperation.safeParse({ ...operation, devise: 'euro' }).success).toBe(false);
  });

  it('refuse un jour mal formé', () => {
    expect(schemaOperation.safeParse({ ...operation, jour: '01/12/2026' }).success).toBe(false);
  });
});

describe('schemaOperation — marque de doublon potentiel (revue #1, D-17)', () => {
  it('conserve l’identifiant de l’opération dont elle est peut-être le doublon (champ facultatif)', () => {
    const marquee = { ...operation, statut: 'brouillon' as const, doublonPotentielDe: 'autre-operation' };
    expect(schemaOperation.parse(marquee).doublonPotentielDe).toBe('autre-operation');
    expect(schemaOperation.parse(operation).doublonPotentielDe).toBeUndefined();
    expect(schemaOperation.safeParse({ ...operation, doublonPotentielDe: '' }).success).toBe(false);
  });
});

describe('schemaDepot', () => {
  const depot: Depot = {
    ...meta,
    dateHeure: '2026-12-01T16:00:00.000Z',
    jour: '2026-12-01',
    montantCentimes: 50000,
    devise: 'EUR',
    repartition: [
      { operateur: 'WU', montantCentimes: 30000 },
      { operateur: 'RIA', montantCentimes: 20000 },
    ],
    compteMasque: '•••• 1234',
    statut: 'valide',
  };

  it('accepte un dépôt réparti', () => {
    expect(schemaDepot.parse(depot)).toEqual(depot);
  });

  it('exige que la répartition soit égale au montant', () => {
    const r = schemaDepot.safeParse({ ...depot, montantCentimes: 60000 });
    expect(r.success).toBe(false);
    if (!r.success) expect(messagesErreurZod(r.error).join(' ')).toMatch(/répartition/i);
  });

  it('exige au moins une ligne et pas deux fois le même opérateur', () => {
    expect(schemaDepot.safeParse({ ...depot, repartition: [] }).success).toBe(false);
    expect(
      schemaDepot.safeParse({
        ...depot,
        repartition: [
          { operateur: 'WU', montantCentimes: 25000 },
          { operateur: 'WU', montantCentimes: 25000 },
        ],
      }).success,
    ).toBe(false);
  });

  it('refuse un numéro de compte complet', () => {
    expect(schemaDepot.safeParse({ ...depot, compteMasque: 'FR7630001007941234567890185' }).success).toBe(false);
  });

  it('exige un motif pour un dépôt annulé', () => {
    expect(schemaDepot.safeParse({ ...depot, statut: 'annule' }).success).toBe(false);
  });
});

describe('schemaPieceJointe', () => {
  const base = {
    id: meta.id,
    nom: 'bordereau.pdf',
    typeMime: 'application/pdf',
    tailleOctets: 1024,
    contenu: new Blob(['x']),
    creeLe: meta.creeLe,
  };

  it('accepte une image ou un PDF ≤ 10 Mo', () => {
    expect(schemaPieceJointe.safeParse(base).success).toBe(true);
    expect(schemaPieceJointe.safeParse({ ...base, typeMime: 'image/jpeg' }).success).toBe(true);
  });

  it('refuse les autres types et les fichiers trop lourds', () => {
    expect(schemaPieceJointe.safeParse({ ...base, typeMime: 'text/html' }).success).toBe(false);
    expect(schemaPieceJointe.safeParse({ ...base, tailleOctets: 10 * 1024 * 1024 + 1 }).success).toBe(false);
  });
});

describe('schemaJournee', () => {
  it('accepte une journée avec balances constatées partielles', () => {
    const journee = {
      jour: '2026-12-01',
      statut: 'cloturee' as const,
      balancesConstatees: { WU: 1200, MG: -500 },
      historique: [{ action: 'cloture' as const, le: meta.creeLe, par: 'Caisse 1' }],
      modifieLe: meta.creeLe,
      version: 2,
    };
    expect(schemaJournee.parse(journee)).toEqual(journee);
  });
});

describe('schemaImportLot / schemaProfilImport / schemaAuditEntree', () => {
  it('valide un lot', () => {
    const lot = {
      id: meta.id,
      nomFichier: 'wu.csv',
      tailleOctets: 2048,
      empreinteFichier: 'a'.repeat(64),
      profilId: null,
      importeLe: meta.creeLe,
      poste: 'Caisse 1',
      statut: 'brouillon' as const,
      rapport: {
        total: 1,
        importees: 1,
        ignorees: 0,
        erreurs: 0,
        doublons: 0,
        lignes: [{ numero: 2, statut: 'importee' as const, messages: [] }],
      },
      modifieLe: meta.creeLe,
      version: 1,
    };
    expect(schemaImportLot.parse(lot)).toEqual(lot);
  });

  it('valide un profil', () => {
    const profil: ProfilImport = {
      id: meta.id,
      nom: 'Générique',
      operateur: 'RIA',
      encodage: 'auto',
      separateur: 'auto',
      lignesAIgnorer: 0,
      aEntete: true,
      mapping: { date: 'Date', montant: 3 },
      formatDate: 'dd/MM/yyyy',
      separateurDecimal: 'auto',
      valeursType: { ENVOI: ['envoi'], RECEPTION: ['paiement'] },
      typeSelonSigne: false,
      valeursParDefaut: { devise: 'EUR' },
      version: 1,
      creeLe: meta.creeLe,
      modifieLe: meta.creeLe,
    };
    expect(schemaProfilImport.parse(profil)).toEqual(profil);
    expect(schemaProfilImport.safeParse({ ...profil, nom: '' }).success).toBe(false);
  });

  it('valide une entrée d’audit', () => {
    const entree = {
      id: meta.id,
      horodatage: meta.creeLe,
      poste: 'Caisse 1',
      action: 'creation' as const,
      entite: 'operation' as const,
      entiteId: meta.id,
      resume: 'Création',
      apres: { a: 1 },
    };
    expect(schemaAuditEntree.parse(entree)).toEqual(entree);
    expect(schemaAuditEntree.safeParse({ ...entree, action: 'piratage' }).success).toBe(false);
  });
});

describe('schemaParametres et valeurs par défaut (D-06)', () => {
  it('les défauts sont valides et conformes à D-06', () => {
    expect(schemaParametres.parse(PARAMETRES_PAR_DEFAUT)).toEqual(PARAMETRES_PAR_DEFAUT);
    expect(PARAMETRES_PAR_DEFAUT).toMatchObject({
      nomPoste: 'Caisse 1',
      deviseParDefaut: 'EUR',
      fraisDansBalance: { WU: 'aucun', RIA: 'aucun', MG: 'aucun' },
      depotsReduisentBalance: true,
      seuilMontantInhabituelCentimes: 300_000,
      seuilSoldeNegatifCentimes: 100_000,
      toleranceEcartCentimes: 100,
      fenetreDoublonMinutes: 10,
      rappelSauvegardeJours: 7,
      verrouillage: { actif: false, delaiInactiviteMinutes: 10, pin: null },
    });
  });

  it('fusionnerParametres complète un enregistrement partiel ou ancien', () => {
    const p = fusionnerParametres({ nomPoste: 'Comptoir', fraisDansBalance: { WU: 'frais' } });
    expect(p.nomPoste).toBe('Comptoir');
    expect(p.fraisDansBalance).toEqual({ WU: 'frais', RIA: 'aucun', MG: 'aucun' });
    expect(p.toleranceEcartCentimes).toBe(100);
    expect(p.verrouillage.delaiInactiviteMinutes).toBe(10);
  });

  it('fusionnerParametres ignore les valeurs invalides au profit des défauts', () => {
    const p = fusionnerParametres({ toleranceEcartCentimes: -3 });
    expect(p.toleranceEcartCentimes).toBe(100);
  });
});

describe('fusionnerParametres : verrouillage et entrées non objet', () => {
  it('fusionne champ par champ le verrouillage', () => {
    const p = fusionnerParametres({ verrouillage: { actif: true, delaiInactiviteMinutes: 0, tentativesEchouees: 2 } });
    expect(p.verrouillage).toEqual({
      actif: true,
      delaiInactiviteMinutes: 10,
      pin: null,
      tentativesEchouees: 2,
      bloqueJusquA: null,
    });
  });

  it('renvoie les défauts pour une entrée non objet', () => {
    expect(fusionnerParametres(null)).toEqual(PARAMETRES_PAR_DEFAUT);
    expect(fusionnerParametres('texte')).toEqual(PARAMETRES_PAR_DEFAUT);
  });

  it('ignore un mode de frais inconnu', () => {
    expect(fusionnerParametres({ fraisDansBalance: { WU: 'tout' } }).fraisDansBalance.WU).toBe('aucun');
  });
});

describe('bornes et liste blanche (revue #10, #17)', () => {
  it('borne les montants à ± MONTANT_MAX_CENTIMES', async () => {
    const { MONTANT_MAX_CENTIMES } = await import('./montants');
    const { schemaCentimes, schemaCentimesPositifs, schemaCentimesPositifsOuNuls } = await import('./schemas');
    expect(schemaCentimesPositifs.safeParse(MONTANT_MAX_CENTIMES).success).toBe(true);
    expect(schemaCentimesPositifs.safeParse(MONTANT_MAX_CENTIMES + 1).success).toBe(false);
    expect(schemaCentimesPositifs.safeParse(Number.MAX_SAFE_INTEGER).success).toBe(false);
    expect(schemaCentimesPositifsOuNuls.safeParse(MONTANT_MAX_CENTIMES + 1).success).toBe(false);
    expect(schemaCentimes.safeParse(-MONTANT_MAX_CENTIMES).success).toBe(true);
    expect(schemaCentimes.safeParse(-MONTANT_MAX_CENTIMES - 1).success).toBe(false);
  });

  it('n’accepte comme justificatif que JPEG, PNG, WebP, HEIC/HEIF et PDF', async () => {
    const { estTypeMimeAutorise } = await import('./schemas');
    for (const t of ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']) expect(estTypeMimeAutorise(t)).toBe(true);
    for (const t of ['image/svg+xml', 'text/html', 'image/gif', 'application/octet-stream', '']) expect(estTypeMimeAutorise(t)).toBe(false);
  });
});
