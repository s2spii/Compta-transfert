import { describe, expect, it } from 'vitest';
import { genererCsv } from '@/export/csv';
import type { RapportImport } from '@/domaine/types';
import { colonnesRapportImport, LIBELLES_STATUT_RAPPORT, resumeRapport } from './rapport';

const rapport: RapportImport = {
  total: 3,
  importees: 1,
  ignorees: 0,
  erreurs: 1,
  doublons: 1,
  lignes: [
    { numero: 2, statut: 'importee', messages: [] },
    { numero: 3, statut: 'erreur', messages: ['Montant invalide : « abc »', 'Date absente'], correction: 'Vérifiez la colonne du montant.' },
    { numero: 4, statut: 'doublon', messages: ['=Doublon certain'] },
  ],
};

describe('rapport d’import', () => {
  it('exporte une ligne CSV par ligne du fichier, messages regroupés', () => {
    const csv = genererCsv(colonnesRapportImport, rapport.lignes, { bom: false });
    expect(csv.split('\r\n')).toEqual([
      'Ligne;Statut;Messages;Correction proposée',
      '2;Importée;;',
      '3;Erreur;Montant invalide : « abc » | Date absente;Vérifiez la colonne du montant.',
      "4;Doublon;'=Doublon certain;",
    ]);
  });

  it('libellés de statut en français', () => {
    expect(LIBELLES_STATUT_RAPPORT).toEqual({ importee: 'Importée', ignoree: 'Ignorée', erreur: 'Erreur', doublon: 'Doublon' });
  });

  it('résume le rapport en une phrase', () => {
    expect(resumeRapport(rapport)).toBe('3 lignes : 1 importée, 1 erreur, 1 doublon écarté');
    expect(resumeRapport({ ...rapport, total: 1, importees: 1, erreurs: 0, doublons: 0, ignorees: 0 })).toBe('1 ligne : 1 importée');
  });
});
