/**
 * Export des mouvements de balance filtrés (CSV / PDF). Le PDF porte aussi les balances courantes.
 */
import type { BalancesCentimes } from '@/domaine/calculs/balances';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR, LIBELLES_STATUT_OPERATION, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import type { ColonneExport } from '@/export/csv';
import { exporterCsv, exporterPdf } from '@/export/exporter';
import { LIBELLES_NATURE_HISTORIQUE, type FiltresHistorique, type LigneHistorique } from './historique';

export const colonnesHistorique: ColonneExport<LigneHistorique>[] = [
  { entete: 'Date et heure', type: 'dateHeure', valeur: (l) => l.horodatage },
  { entete: 'Opérateur', valeur: (l) => LIBELLES_OPERATEUR[l.operateur] },
  { entete: 'Nature', valeur: (l) => LIBELLES_NATURE_HISTORIQUE[l.nature] },
  { entete: 'Référence', valeur: (l) => l.reference },
  { entete: 'Statut', valeur: (l) => LIBELLES_STATUT_OPERATION[l.statut] },
  { entete: 'Comptée', valeur: (l) => (l.comptee ? 'Oui' : `Non (${l.motifNonComptee ?? ''})`) },
  { entete: 'Montant', type: 'montant', valeur: (l) => l.montantCentimes },
  { entete: 'Variation', type: 'montant', valeur: (l) => l.variationCentimes },
  { entete: 'Balance opérateur après', type: 'montant', valeur: (l) => l.balanceApresCentimes },
  { entete: 'Balance globale après', type: 'montant', valeur: (l) => l.balanceGlobaleApresCentimes },
];

export function resumeBalances(b: BalancesCentimes): string {
  return `${OPERATEURS_ORDONNES.map((op) => `${LIBELLES_OPERATEUR[op]} ${formaterMontant(b.parOperateurCentimes[op])}`).join(' · ')} · Total ${formaterMontant(b.globaleCentimes)}`;
}

export async function exporterHistorique(
  format: 'csv' | 'pdf',
  lignes: readonly LigneHistorique[],
  balances: BalancesCentimes,
  filtres: FiltresHistorique,
): Promise<void> {
  const base = { colonnes: colonnesHistorique, lignes, nomFichier: 'Mouvements de balance', objet: 'mouvements de balance filtrés', filtres };
  if (format === 'csv') await exporterCsv(base);
  else await exporterPdf({ ...base, titre: 'Balances et mouvements', sousTitre: `Balances courantes : ${resumeBalances(balances)}`, orientation: 'paysage' });
}
