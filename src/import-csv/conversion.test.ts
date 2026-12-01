import { describe, expect, it } from 'vitest';
import { convertirValeurs, normaliserDevise, reconnaitreOperateur, reconnaitreType } from './conversion';
import type { ConfigurationImport } from './types';

const config = (modifs: Partial<ConfigurationImport> = {}): ConfigurationImport => ({
  operateur: 'WU',
  encodage: 'auto',
  separateur: 'auto',
  lignesAIgnorer: 0,
  aEntete: true,
  mapping: {},
  formatDate: 'dd/MM/yyyy HH:mm',
  separateurDecimal: 'auto',
  valeursType: { ENVOI: ['Envoi'], RECEPTION: ['Paiement'] },
  typeSelonSigne: false,
  valeursParDefaut: {},
  ...modifs,
});

describe('reconnaitreType', () => {
  it('compare sans casse ni accents aux valeurs du profil, puis aux mots usuels', () => {
    const valeurs = { ENVOI: ['Émis'], RECEPTION: ['PAY-OUT'] };
    expect(reconnaitreType('emis', valeurs)).toBe('ENVOI');
    expect(reconnaitreType('pay out', valeurs)).toBe('RECEPTION');
    expect(reconnaitreType('Réception', valeurs)).toBe('RECEPTION');
    expect(reconnaitreType('SEND', valeurs)).toBe('ENVOI');
    expect(reconnaitreType('Inconnu', valeurs)).toBeNull();
  });

  it('« Payé » / « Paid » sont des statuts, pas des types : ils ne sont pas reconnus d’office (revue #6)', () => {
    const vides = { ENVOI: [], RECEPTION: [] };
    for (const v of ['Payé', 'paye', 'Paid', 'PAID']) expect(reconnaitreType(v, vides), v).toBeNull();
    // Un profil peut toujours les déclarer explicitement.
    expect(reconnaitreType('Paid', { ENVOI: [], RECEPTION: ['Paid'] })).toBe('RECEPTION');
  });
});

describe('reconnaitreOperateur', () => {
  it('reconnaît les codes et noms usuels et les valeurs du profil', () => {
    expect(reconnaitreOperateur('Western Union', undefined)).toBe('WU');
    expect(reconnaitreOperateur('moneygram', undefined)).toBe('MG');
    expect(reconnaitreOperateur('RIA', undefined)).toBe('RIA');
    expect(reconnaitreOperateur('W.U.', { WU: ['W.U.'] })).toBe('WU');
    expect(reconnaitreOperateur('Wise', undefined)).toBeNull();
  });
});

describe('normaliserDevise', () => {
  it('met en majuscules et traduit le symbole euro', () => {
    expect(normaliserDevise(' eur ')).toBe('EUR');
    expect(normaliserDevise('€')).toBe('EUR');
    expect(normaliserDevise('usd')).toBe('USD');
    expect(normaliserDevise('Euros')).toBeNull();
  });
});

describe('convertirValeurs', () => {
  it('convertit une ligne complète', () => {
    const r = convertirValeurs(
      {
        dateHeure: '01/12/2026 14:05',
        type: 'Envoi',
        montant: '1 234,56',
        frais: '12,00',
        commission: '3,5',
        devise: 'eur',
        mtcn: '123 456 7890',
        reference: 'R-1',
        client: 'Mme Exemple',
        commentaire: 'RAS',
      },
      config(),
    );
    expect(r.erreurs).toEqual({});
    expect(r.convertie).toEqual({
      dateHeure: new Date(2026, 11, 1, 14, 5).toISOString(),
      operateur: 'WU',
      type: 'ENVOI',
      montantCentimes: 123_456,
      fraisCentimes: 1_200,
      commissionCentimes: 350,
      devise: 'EUR',
      mtcn: '123 456 7890',
      reference: 'R-1',
      client: 'Mme Exemple',
      commentaire: 'RAS',
    });
  });

  it('combine une date et une heure situées dans deux colonnes', () => {
    const r = convertirValeurs({ date: '30/11/2026', heure: '09:15', type: 'Envoi', montant: '10' }, config({ formatDate: 'dd/MM/yyyy' }));
    expect(r.convertie.dateHeure).toBe(new Date(2026, 10, 30, 9, 15).toISOString());
  });

  it('signale une date illisible avec le format attendu', () => {
    const r = convertirValeurs({ dateHeure: '31/02/2026', type: 'Envoi', montant: '10' }, config({ formatDate: 'dd/MM/yyyy' }));
    expect(r.convertie.dateHeure).toBeUndefined();
    expect(r.erreurs.dateHeure).toBe('Date illisible : « 31/02/2026 » (format attendu : jj/mm/aaaa)');
  });

  it('signale une heure illisible', () => {
    const r = convertirValeurs({ date: '30/11/2026', heure: '25h', type: 'Envoi', montant: '10' }, config({ formatDate: 'dd/MM/yyyy' }));
    expect(r.erreurs.dateHeure).toBe('Heure illisible : « 25h »');
  });

  it('signale une date absente', () => {
    expect(convertirValeurs({ type: 'Envoi', montant: '10' }, config()).erreurs.dateHeure).toBe('Date absente');
  });

  it('applique le séparateur décimal du profil', () => {
    const r = convertirValeurs({ dateHeure: '01/12/2026 10:00', type: 'Envoi', montant: '1.234' }, config({ separateurDecimal: '.' }));
    expect(r.convertie.montantCentimes).toBe(123);
  });

  describe('séparateur décimal automatique (revue #4)', () => {
    const ligne = (montant: string, frais?: string) => ({ dateHeure: '01/12/2026 10:00', type: 'Envoi', montant, ...(frais ? { frais } : {}) });

    it('ne devine pas un montant ambigu (« 1,500 », « 1.500 ») sans indice dans la colonne', () => {
      for (const montant of ['1,500', '1.500']) {
        const r = convertirValeurs(ligne(montant), config());
        expect(r.convertie.montantCentimes, montant).toBeUndefined();
        expect(r.erreurs.montantCentimes).toMatch(/^Montant ambigu : « 1.500 » se lit 1,50\s€ ou 1\s500,00\s€/u);
      }
      expect(convertirValeurs(ligne('2,000', '1.500'), config()).erreurs.fraisCentimes).toMatch(/^Frais ambigus/);
    });

    it('lit les montants avec le séparateur déduit de la colonne', () => {
      expect(convertirValeurs(ligne('1,500'), config(), { separateursDecimaux: { montant: ',' } }).convertie.montantCentimes).toBe(150);
      expect(convertirValeurs(ligne('1.500'), config(), { separateursDecimaux: { montant: ',' } }).convertie.montantCentimes).toBe(150_000);
      expect(convertirValeurs(ligne('1,500'), config(), { separateursDecimaux: { montant: '.' } }).convertie.montantCentimes).toBe(150_000);
    });

    it('les montants non ambigus restent lus normalement', () => {
      expect(convertirValeurs(ligne('12,34'), config()).convertie.montantCentimes).toBe(1_234);
      expect(convertirValeurs(ligne('1 500'), config()).convertie.montantCentimes).toBe(150_000);
    });

    it('un séparateur imposé par le profil n’est jamais ambigu', () => {
      expect(convertirValeurs(ligne('1.500'), config({ separateurDecimal: ',' })).convertie.montantCentimes).toBe(150_000);
      expect(convertirValeurs(ligne('1,500'), config({ separateurDecimal: '.' }), { separateursDecimaux: { montant: ',' } }).convertie.montantCentimes).toBe(150_000);
    });
  });

  it('signale un montant illisible ou absent', () => {
    expect(convertirValeurs({ dateHeure: '01/12/2026 10:00', type: 'Envoi', montant: 'abc' }, config()).erreurs.montantCentimes).toBe('Montant invalide : « abc »');
    expect(convertirValeurs({ dateHeure: '01/12/2026 10:00', type: 'Envoi' }, config()).erreurs.montantCentimes).toBe('Montant absent');
  });

  it('garde un montant négatif tel quel sans « type selon le signe »', () => {
    const r = convertirValeurs({ dateHeure: '01/12/2026 10:00', type: 'Envoi', montant: '-50,00' }, config());
    expect(r.convertie).toMatchObject({ type: 'ENVOI', montantCentimes: -5_000 });
  });

  it('type selon le signe : négatif ⇒ réception (valeur absolue), positif ⇒ envoi', () => {
    const c = config({ typeSelonSigne: true });
    expect(convertirValeurs({ dateHeure: '01/12/2026 10:00', montant: '-50,00' }, c).convertie).toMatchObject({ type: 'RECEPTION', montantCentimes: 5_000 });
    expect(convertirValeurs({ dateHeure: '01/12/2026 10:00', montant: '50,00' }, c).convertie).toMatchObject({ type: 'ENVOI', montantCentimes: 5_000 });
    expect(convertirValeurs({ dateHeure: '01/12/2026 10:00', montant: '50,00', type: 'Paiement' }, c).convertie.type).toBe('RECEPTION');
  });

  it('type selon le signe : une valeur de type non reconnue reste une erreur (revue #5)', () => {
    const c = config({ typeSelonSigne: true });
    for (const type of ['Refund', 'Change', 'Annulé']) {
      const r = convertirValeurs({ dateHeure: '01/12/2026 10:00', montant: '100,00', type }, c);
      expect(r.erreurs.type, type).toBe(`Type inconnu : « ${type} »`);
      expect(r.convertie.type).toBeUndefined();
    }
    // Cellule de type vide : le signe décide.
    expect(convertirValeurs({ dateHeure: '01/12/2026 10:00', montant: '100,00' }, c).convertie.type).toBe('ENVOI');
  });

  it('type selon le signe : un type explicite contredit par le signe est signalé (suite revue import)', () => {
    const c = config({ typeSelonSigne: true });
    const r = convertirValeurs({ dateHeure: '01/12/2026 10:00', montant: '-50,00', type: 'Send' }, c);
    expect(r.convertie).toMatchObject({ type: 'RECEPTION', montantCentimes: 5_000 });
    expect(r.avertissements.type).toMatch(/« Send ».*envoi.*montant négatif.*réception/);
    // Type cohérent avec le signe, ou cellule vide : rien à signaler.
    expect(convertirValeurs({ dateHeure: '01/12/2026 10:00', montant: '-50,00', type: 'Paiement' }, c).avertissements.type).toBeUndefined();
    expect(convertirValeurs({ dateHeure: '01/12/2026 10:00', montant: '-50,00' }, c).avertissements.type).toBeUndefined();
  });

  it('signale un type inconnu ou absent', () => {
    expect(convertirValeurs({ dateHeure: '01/12/2026 10:00', type: 'Change', montant: '10' }, config()).erreurs.type).toBe('Type inconnu : « Change »');
    expect(convertirValeurs({ dateHeure: '01/12/2026 10:00', montant: '10' }, config()).erreurs.type).toBe('Type absent');
  });

  it('lit l’opérateur dans une colonne quand le profil n’en fixe pas', () => {
    const c = config({ operateur: null, valeursOperateur: { MG: ['MGI'] } });
    expect(convertirValeurs({ dateHeure: '01/12/2026 10:00', type: 'Envoi', montant: '10', operateur: 'mgi' }, c).convertie.operateur).toBe('MG');
    expect(convertirValeurs({ dateHeure: '01/12/2026 10:00', type: 'Envoi', montant: '10', operateur: 'Wise' }, c).erreurs.operateur).toBe('Opérateur inconnu : « Wise »');
    expect(convertirValeurs({ dateHeure: '01/12/2026 10:00', type: 'Envoi', montant: '10' }, c).erreurs.operateur).toBe('Opérateur absent');
  });

  it('l’opérateur fixe du profil l’emporte sur la colonne', () => {
    expect(convertirValeurs({ dateHeure: '01/12/2026 10:00', type: 'Envoi', montant: '10', operateur: 'RIA' }, config()).convertie.operateur).toBe('WU');
  });

  it('signale une devise, des frais ou une commission illisibles', () => {
    const r = convertirValeurs({ dateHeure: '01/12/2026 10:00', type: 'Envoi', montant: '10', devise: 'Euros', frais: 'x', commission: 'y' }, config());
    expect(r.erreurs).toEqual({
      devise: 'Devise inconnue : « Euros » (code à 3 lettres attendu, ex. EUR)',
      fraisCentimes: 'Frais invalides : « x »',
      commissionCentimes: 'Commission invalide : « y »',
    });
  });
});
