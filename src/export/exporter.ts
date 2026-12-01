/**
 * Raccourcis pour les pages : génère le fichier, le télécharge et trace l'export dans l'audit
 * (D-10). C'est la seule dépendance de `export/` vers `donnees/` (journal d'audit).
 */
import { journaliserExport } from '@/donnees/audit';
import { genererBlobCsv, type ColonneExport } from './csv';
import { genererPdfTableau, type OptionsPdfTableau } from './pdf';
import { nomFichierExport, telechargerBlob } from './telechargement';

export interface OptionsExport<T> {
  colonnes: readonly ColonneExport<T>[];
  lignes: readonly T[];
  /** Base du nom de fichier (« Opérations du jour ») ; horodatage et extension ajoutés. */
  nomFichier: string;
  /** Description pour l'audit (« opérations du 01/12/2026 »). */
  objet: string;
  /** Filtres appliqués, copiés dans l'audit. */
  filtres?: unknown;
}

/** Exporte en CSV (D-10), télécharge et journalise. */
export async function exporterCsv<T>(options: OptionsExport<T>): Promise<void> {
  telechargerBlob(genererBlobCsv(options.colonnes, options.lignes), nomFichierExport(options.nomFichier, 'csv'));
  await journaliserExport({ format: 'csv', objet: options.objet, nombreLignes: options.lignes.length, filtres: options.filtres });
}

/** Exporte en PDF (jsPDF chargé à la demande), télécharge et journalise. */
export async function exporterPdf<T>(
  options: OptionsExport<T> & Pick<OptionsPdfTableau<T>, 'titre' | 'sousTitre' | 'totaux' | 'orientation'>,
): Promise<void> {
  const blob = await genererPdfTableau({
    titre: options.titre,
    colonnes: options.colonnes,
    lignes: options.lignes,
    ...(options.sousTitre !== undefined ? { sousTitre: options.sousTitre } : {}),
    ...(options.totaux !== undefined ? { totaux: options.totaux } : {}),
    ...(options.orientation !== undefined ? { orientation: options.orientation } : {}),
  });
  telechargerBlob(blob, nomFichierExport(options.nomFichier, 'pdf'));
  await journaliserExport({ format: 'pdf', objet: options.objet, nombreLignes: options.lignes.length, filtres: options.filtres });
}
