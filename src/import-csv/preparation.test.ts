import { describe, expect, it } from 'vitest';
import type { ProfilImport } from '@/domaine/types';
import { lectureAutomatique, lectureAvecProfil, valeursDistinctes } from './preparation';
import { PROFILS_PREDEFINIS } from './profils/registre';

const octets = (texte: string) => new TextEncoder().encode(texte);

describe('lectureAutomatique', () => {
  it('sans profil reconnu : mapping suggéré, format de date déduit, opérateur à choisir', async () => {
    const r = await lectureAutomatique(octets('Jour;Somme;Sens\n2026-11-30;150,00;Envoi\n2026-11-30;80,00;Retrait\n'), PROFILS_PREDEFINIS);
    expect(r.profil).toBeNull();
    expect(r.mapping.indices).toEqual({ date: 0, montant: 1, type: 2 });
    expect(r.configuration).toMatchObject({ operateur: null, formatDate: 'yyyy-MM-dd', mapping: { date: 'Jour', montant: 'Somme', type: 'Sens' }, typeSelonSigne: false });
  });

  it('saute les lignes de titre et déduit « montant négatif = réception » sans colonne de type', async () => {
    const r = await lectureAutomatique(octets('Relevé\n\nDate;Montant\n30/11/2026 10:00;-50,00\n30/11/2026 11:00;20,00\n'), PROFILS_PREDEFINIS);
    expect(r.configuration.lignesAIgnorer).toBe(2);
    expect(r.lecture.tableau.entetes).toEqual(['Date', 'Montant']);
    expect(r.mapping.indices).toEqual({ dateHeure: 0, montant: 1 });
    expect(r.configuration).toMatchObject({ typeSelonSigne: true, formatDate: 'dd/MM/yyyy HH:mm' });
  });

  it('reconnaît un profil de l’utilisateur et applique ses réglages de lecture', async () => {
    const profil: ProfilImport = {
      ...PROFILS_PREDEFINIS[0]!,
      id: 'u-ria',
      nom: 'Relevé RIA boutique',
      predefini: false,
      operateur: 'RIA',
      separateur: ',',
      mapping: { dateHeure: 'Quand', montant: 'Combien', reference: 'Ref' },
    };
    const r = await lectureAutomatique(octets('Quand,Combien,Ref\n30/11/2026 10:00,"12,50",A\n'), [...PROFILS_PREDEFINIS, profil]);
    expect(r.profil?.id).toBe('u-ria');
    expect(r.lecture.separateur).toMatchObject({ separateur: ',', source: 'force' });
    expect(r.configuration.operateur).toBe('RIA');
    expect(r.mapping.indices).toEqual({ dateHeure: 0, montant: 1, reference: 2 });
  });
});

describe('lectureAvecProfil', () => {
  it('lit le fichier selon le profil choisi', async () => {
    const r = await lectureAvecProfil(octets('Date;Heure;Montant\n30/11/2026;10:00;12,00\n'), PROFILS_PREDEFINIS[0]!);
    expect(r.profil.id).toBe(PROFILS_PREDEFINIS[0]!.id);
    expect(r.mapping.indices).toMatchObject({ date: 0, heure: 1, montant: 2 });
  });
});

describe('valeursDistinctes', () => {
  it('liste les valeurs différentes d’une colonne avec leur nombre, sans tenir compte des vides', () => {
    const tableau = { lignes: [{ numero: 2, cellules: ['Envoi'] }, { numero: 3, cellules: [' envoi '] }, { numero: 4, cellules: ['Paiement'] }, { numero: 5, cellules: [''] }] };
    expect(valeursDistinctes(tableau, 0)).toEqual([
      { valeur: 'Envoi', nombre: 2 },
      { valeur: 'Paiement', nombre: 1 },
    ]);
  });
});
