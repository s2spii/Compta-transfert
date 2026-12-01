/**
 * Rapport d'import : libellés, résumé lisible et colonnes d'export CSV (D-10, via `exporterCsv`).
 */
import type { ImportLot, LigneRapportImport, RapportImport, StatutLigneImport } from '@/domaine/types';
import { pluriel } from '@/domaine/texte';
import type { ColonneExport } from '@/export/csv';
import { exporterCsv } from '@/export/exporter';

export const LIBELLES_STATUT_RAPPORT: Readonly<Record<StatutLigneImport, string>> = {
  importee: 'Importée',
  ignoree: 'Ignorée',
  erreur: 'Erreur',
  doublon: 'Doublon',
};

export const colonnesRapportImport: readonly ColonneExport<LigneRapportImport>[] = [
  { entete: 'Ligne', type: 'nombre', valeur: (l) => l.numero },
  { entete: 'Statut', valeur: (l) => LIBELLES_STATUT_RAPPORT[l.statut] },
  { entete: 'Messages', valeur: (l) => l.messages.join(' | ') },
  { entete: 'Correction proposée', valeur: (l) => l.correction },
];

/** « 6 lignes : 4 importées, 1 erreur, 1 doublon écarté, 2 ignorées ». */
export function resumeRapport(rapport: RapportImport): string {
  const parties = [pluriel(rapport.importees, 'importée')];
  if (rapport.erreurs > 0) parties.push(pluriel(rapport.erreurs, 'erreur'));
  if (rapport.doublons > 0) parties.push(pluriel(rapport.doublons, 'doublon écarté', 'doublons écartés'));
  if (rapport.ignorees > 0) parties.push(pluriel(rapport.ignorees, 'ignorée'));
  return `${pluriel(rapport.total, 'ligne')} : ${parties.join(', ')}`;
}

/** Télécharge le rapport d'un lot en CSV (export tracé dans l'audit). */
export async function exporterRapportLot(lot: Pick<ImportLot, 'nomFichier' | 'rapport'>): Promise<void> {
  await exporterCsv({
    colonnes: colonnesRapportImport,
    lignes: lot.rapport.lignes,
    nomFichier: `Rapport import ${lot.nomFichier.replace(/\.[^.]+$/, '')}`,
    objet: `rapport de l’import « ${lot.nomFichier} »`,
  });
}
