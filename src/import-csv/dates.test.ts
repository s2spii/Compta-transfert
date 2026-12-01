import { describe, expect, it } from 'vitest';
import { formatDateLisible, formatsDateAmbigus, parserDateImport, parserHeure, suggererFormatDate } from './dates';

const local = (iso: Date | null) => (iso ? `${iso.getFullYear()}-${iso.getMonth() + 1}-${iso.getDate()} ${iso.getHours()}:${iso.getMinutes()}:${iso.getSeconds()}` : null);

describe('parserDateImport', () => {
  it('lit une date au format du profil (heure locale)', () => {
    expect(local(parserDateImport('01/12/2026 14:05', 'dd/MM/yyyy HH:mm'))).toBe('2026-12-1 14:5:0');
    expect(local(parserDateImport('2026-11-30', 'yyyy-MM-dd'))).toBe('2026-11-30 0:0:0');
  });

  it('accepte plusieurs formats séparés par « | »', () => {
    expect(local(parserDateImport('2026-11-30', 'dd/MM/yyyy|yyyy-MM-dd'))).toBe('2026-11-30 0:0:0');
  });

  it('tolère l’absence d’heure ou la présence de secondes non prévues par le format', () => {
    expect(local(parserDateImport('01/12/2026', 'dd/MM/yyyy HH:mm'))).toBe('2026-12-1 0:0:0');
    expect(local(parserDateImport('01/12/2026 14:05:30', 'dd/MM/yyyy HH:mm'))).toBe('2026-12-1 14:5:30');
  });

  it('accepte toujours l’ISO 8601 complet', () => {
    expect(parserDateImport('2026-11-30T10:00:00Z', 'dd/MM/yyyy')?.toISOString()).toBe('2026-11-30T10:00:00.000Z');
  });

  it('refuse une date impossible ou hors format', () => {
    expect(parserDateImport('32/13/2026', 'dd/MM/yyyy')).toBeNull();
    expect(parserDateImport('hier', 'dd/MM/yyyy')).toBeNull();
    expect(parserDateImport('', 'dd/MM/yyyy')).toBeNull();
    expect(parserDateImport('01/12/26', 'dd/MM/yyyy')).toBeNull();
  });
});

describe('parserHeure', () => {
  it('lit les écritures courantes', () => {
    expect(parserHeure('14:05')).toEqual({ heures: 14, minutes: 5, secondes: 0 });
    expect(parserHeure('9:05:30')).toEqual({ heures: 9, minutes: 5, secondes: 30 });
    expect(parserHeure('14h05')).toEqual({ heures: 14, minutes: 5, secondes: 0 });
    expect(parserHeure('14h')).toEqual({ heures: 14, minutes: 0, secondes: 0 });
    expect(parserHeure('2:05 PM')).toEqual({ heures: 14, minutes: 5, secondes: 0 });
    expect(parserHeure('12:10 am')).toEqual({ heures: 0, minutes: 10, secondes: 0 });
  });

  it('refuse une heure invalide', () => {
    expect(parserHeure('25:00')).toBeNull();
    expect(parserHeure('10:75')).toBeNull();
    expect(parserHeure('midi')).toBeNull();
  });
});

describe('suggererFormatDate', () => {
  it('propose le format qui lit toutes les valeurs (jour avant mois par défaut)', () => {
    expect(suggererFormatDate(['01/12/2026', '02/12/2026'])).toBe('dd/MM/yyyy');
    expect(suggererFormatDate(['2026-12-01 14:05:00'])).toBe('yyyy-MM-dd HH:mm:ss');
    expect(suggererFormatDate(['01.12.2026 14:05'])).toBe('dd.MM.yyyy HH:mm');
  });

  it('reconnaît le format américain quand le jour dépasse 12', () => {
    expect(suggererFormatDate(['12/01/2026', '12/31/2026'])).toBe('MM/dd/yyyy');
  });

  it('renvoie null si rien ne convient', () => {
    expect(suggererFormatDate(['n’importe quoi'])).toBeNull();
    expect(suggererFormatDate([])).toBeNull();
  });
});

describe('formatsDateAmbigus (revue #18)', () => {
  it('repère des dates lisibles en jour/mois ET en mois/jour, avec des lectures différentes', () => {
    expect(formatsDateAmbigus(['03/04/2026 10:00', '05/06/2026 11:30'])).toEqual({
      jourMois: 'dd/MM/yyyy HH:mm',
      moisJour: 'MM/dd/yyyy HH:mm',
      exemple: '03/04/2026 10:00',
    });
    expect(formatsDateAmbigus(['03/04/2026', '', '12/11/2026'])).toMatchObject({ jourMois: 'dd/MM/yyyy', moisJour: 'MM/dd/yyyy' });
  });

  it('n’est pas ambigu dès qu’une valeur a un jour supérieur à 12, ou si les deux lectures coïncident', () => {
    expect(formatsDateAmbigus(['03/04/2026', '25/04/2026'])).toBeNull();
    expect(formatsDateAmbigus(['04/13/2026', '03/04/2026'])).toBeNull();
    expect(formatsDateAmbigus(['04/04/2026', '11/11/2026'])).toBeNull();
    expect(formatsDateAmbigus(['2026-04-03', '2026-05-06'])).toBeNull();
    expect(formatsDateAmbigus([])).toBeNull();
  });
});

describe('formatDateLisible', () => {
  it('traduit un format date-fns en notation française', () => {
    expect(formatDateLisible('dd/MM/yyyy HH:mm')).toBe('jj/mm/aaaa hh:mm');
    expect(formatDateLisible('dd/MM/yyyy|yyyy-MM-dd')).toBe('jj/mm/aaaa ou aaaa-mm-jj');
  });
});
