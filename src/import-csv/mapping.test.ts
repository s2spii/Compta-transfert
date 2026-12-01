import { describe, expect, it } from 'vitest';
import {
  extraireValeurs,
  mappingPourProfil,
  normaliserCle,
  resoudreColonne,
  resoudreMapping,
  suggererMapping,
} from './mapping';

describe('normaliserCle', () => {
  it('minuscules, sans accents, ponctuation remplacée par des espaces', () => {
    expect(normaliserCle('  Date/Heure ')).toBe('date heure');
    expect(normaliserCle('N° Opération')).toBe('n operation');
    expect(normaliserCle('MONTANT (EUR)')).toBe('montant eur');
    expect(normaliserCle('Type d’opération')).toBe('type d operation');
  });
});

describe('resoudreColonne', () => {
  const entetes = ['Date', 'Montant (EUR)', 'Référence'];

  it('trouve une colonne par son nom exact ou normalisé', () => {
    expect(resoudreColonne('Date', entetes)).toBe(0);
    expect(resoudreColonne('montant eur', entetes)).toBe(1);
    expect(resoudreColonne('REFERENCE', entetes)).toBe(2);
  });

  it('trouve une colonne par son index (0 = première)', () => {
    expect(resoudreColonne(2, entetes)).toBe(2);
  });

  it('renvoie null si la colonne n’existe pas', () => {
    expect(resoudreColonne('MTCN', entetes)).toBeNull();
    expect(resoudreColonne(3, entetes)).toBeNull();
  });
});

describe('resoudreMapping', () => {
  it('convertit le mapping en index et liste les colonnes introuvables', () => {
    const r = resoudreMapping({ date: 'Date', montant: 1, mtcn: 'MTCN' }, ['Date', 'Montant']);
    expect(r.indices).toEqual({ date: 0, montant: 1 });
    expect(r.introuvables).toEqual([{ champ: 'mtcn', colonne: 'MTCN' }]);
  });
});

describe('extraireValeurs', () => {
  it('lit les cellules mappées (espaces retirés) et complète par les valeurs par défaut', () => {
    const valeurs = extraireValeurs([' 01/12/2026 ', '150,00', '', 'x'], { date: 0, montant: 1, devise: 2 }, { devise: 'EUR', type: 'ENVOI' });
    expect(valeurs).toEqual({ date: '01/12/2026', montant: '150,00', devise: 'EUR', type: 'ENVOI' });
  });

  it('ignore une cellule absente (ligne trop courte)', () => {
    expect(extraireValeurs(['01/12/2026'], { date: 0, montant: 4 }, {})).toEqual({ date: '01/12/2026' });
  });
});

describe('suggererMapping', () => {
  it('reconnaît les en-têtes français usuels', () => {
    const entetes = ['Date', 'Heure', 'Opérateur', 'Type', 'Montant', 'Frais', 'Devise', 'MTCN', 'Référence', 'Client', 'Commentaire'];
    expect(suggererMapping(entetes)).toEqual({
      date: 0,
      heure: 1,
      operateur: 2,
      type: 3,
      montant: 4,
      frais: 5,
      devise: 6,
      mtcn: 7,
      reference: 8,
      client: 9,
      commentaire: 10,
    });
  });

  it('reconnaît les en-têtes anglais, sans tenir compte de la casse ni des accents', () => {
    const entetes = ['TRANSACTION DATE', 'Time', 'Principal', 'Fee', 'Currency', 'MTCN', 'Sender', 'Transaction Type'];
    expect(suggererMapping(entetes)).toEqual({ date: 0, heure: 1, montant: 2, frais: 3, devise: 4, mtcn: 5, client: 6, type: 7 });
  });

  it('associe « Date/Heure » au champ date et heure', () => {
    expect(suggererMapping(['Date/Heure', 'Montant'])).toEqual({ dateHeure: 0, montant: 1 });
  });

  it('chaque colonne et chaque champ ne sont utilisés qu’une fois', () => {
    const s = suggererMapping(['Montant', 'Montant des frais', 'Commission agent', 'Date opération', 'Divers']);
    expect(s).toEqual({ montant: 0, frais: 1, commission: 2, date: 3 });
  });

  it('une colonne « Date » contenant aussi l’heure devient « date et heure »', () => {
    const s = suggererMapping(['Date', 'Montant'], [['01/12/2026 14:05', '12,00'], ['01/12/2026 15:10', '13,00']]);
    expect(s).toEqual({ dateHeure: 0, montant: 1 });
  });

  it('une colonne « Statut » n’est jamais prise pour le type d’opération (revue #6)', () => {
    expect(suggererMapping(['Date', 'Opérateur', 'Montant', 'Statut', 'MTCN'])).toEqual({ date: 0, operateur: 1, montant: 2, statut: 3, mtcn: 4 });
    expect(suggererMapping(['Status', 'Amount']).type).toBeUndefined();
    expect(suggererMapping(['État', 'Montant']).type).toBeUndefined();
    expect(suggererMapping(['Transaction Status', 'Transaction Type', 'Amount'])).toEqual({ statut: 0, type: 1, montant: 2 });
  });

  it('ne propose rien pour des en-têtes inconnus', () => {
    expect(suggererMapping(['Colonne 1', 'Colonne 2'])).toEqual({});
  });
});

describe('mappingPourProfil', () => {
  it('enregistre les noms de colonnes quand le fichier a un en-tête', () => {
    expect(mappingPourProfil({ date: 0, montant: 2 }, ['Date', 'X', 'Montant'], true)).toEqual({ date: 'Date', montant: 'Montant' });
  });

  it('enregistre les index sans en-tête', () => {
    expect(mappingPourProfil({ date: 0, montant: 2 }, ['Colonne 1', 'Colonne 2', 'Colonne 3'], false)).toEqual({ date: 0, montant: 2 });
  });
});
