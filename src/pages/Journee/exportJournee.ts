/**
 * Export d'une journée (CSV / PDF) : un seul tableau regroupant le récapitulatif par
 * opérateur, les opérations et les dépôts du jour.
 */
import type { RecapJournee } from '@/domaine/calculs/journee';
import { formaterJour } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR, LIBELLES_STATUT_DEPOT, LIBELLES_STATUT_OPERATION, LIBELLES_TYPE, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import type { Depot, Operation } from '@/domaine/types';
import { exporterCsv, exporterPdf } from '@/export/exporter';
import type { ColonneExport } from '@/export/csv';

export interface LigneExportJournee {
  rubrique: 'Récapitulatif' | 'Opération' | 'Dépôt';
  dateHeure: string | null;
  operateur: string;
  libelle: string;
  statut: string;
  montantCentimes: number | null;
  detail: string;
}

export const colonnesExportJournee: ColonneExport<LigneExportJournee>[] = [
  { entete: 'Rubrique', valeur: (l) => l.rubrique },
  { entete: 'Date et heure', type: 'dateHeure', valeur: (l) => l.dateHeure },
  { entete: 'Opérateur', valeur: (l) => l.operateur },
  { entete: 'Libellé', valeur: (l) => l.libelle },
  { entete: 'Statut', valeur: (l) => l.statut },
  { entete: 'Montant', type: 'montant', valeur: (l) => l.montantCentimes },
  { entete: 'Détail', valeur: (l) => l.detail },
];

export function construireLignesJournee(recap: RecapJournee, operations: readonly Operation[], depots: readonly Depot[]): LigneExportJournee[] {
  const m = (c: number) => formaterMontant(c);
  const lignes: LigneExportJournee[] = [];
  // Revue #15 : le détail s'additionne (part des frais intégrée, dépôts sans effet signalés).
  const mouvements = (r: RecapJournee['global']): string[] => {
    const partFrais = r.envois.impactBalanceCentimes - r.envois.totalCentimes;
    return [
      `Ouverture ${m(r.ouvertureCentimes)}`,
      `Envois ${r.envois.nombre} (${m(r.envois.totalCentimes)})`,
      ...(partFrais !== 0 ? [`Part des frais ${m(partFrais)}`] : []),
      `Réceptions ${r.receptions.nombre} (${m(r.receptions.totalCentimes)})`,
      `Dépôts ${m(r.depots.totalCentimes)}${recap.depotsReduisentBalance ? '' : ' (sans effet sur la balance)'}`,
    ];
  };
  for (const op of OPERATEURS_ORDONNES) {
    const r = recap.parOperateur[op];
    lignes.push({
      rubrique: 'Récapitulatif',
      dateHeure: null,
      operateur: LIBELLES_OPERATEUR[op],
      libelle: 'Clôture calculée',
      statut: '',
      montantCentimes: r.clotureCalculeeCentimes,
      detail: [
        ...mouvements(r),
        r.constateeCentimes === null ? 'Constatée non saisie' : `Constatée ${m(r.constateeCentimes)}, écart ${formaterMontant(r.ecartCentimes ?? 0, 'EUR', { signe: 'toujours' })}`,
      ].join(' ; '),
    });
  }
  const g = recap.global;
  lignes.push({
    rubrique: 'Récapitulatif',
    dateHeure: null,
    operateur: 'Total',
    libelle: 'Clôture calculée',
    statut: '',
    montantCentimes: g.clotureCalculeeCentimes,
    detail: [
      ...mouvements(g),
      g.ecartCentimes === null ? 'Aucun écart saisi' : `Écart ${formaterMontant(g.ecartCentimes, 'EUR', { signe: 'toujours' })}`,
      // D-19 : montants figés à la clôture, et écart avec le recalcul actuel s'il y en a un.
      ...(recap.figee && recap.ecartDepuisCloture
        ? [
            // Revue K (défaut n° 5) : seul un montant différent est un écart.
            recap.ecartDepuisCloture.montantsModifies
              ? `Montants figés à la clôture ; écart depuis la clôture ${formaterMontant(recap.ecartDepuisCloture.globalCentimes, 'EUR', { signe: 'toujours' })}`
              : 'Montants figés à la clôture',
          ]
        : []),
    ].join(' ; '),
  });
  for (const o of operations) {
    lignes.push({
      rubrique: 'Opération',
      dateHeure: o.dateHeure,
      operateur: LIBELLES_OPERATEUR[o.operateur],
      libelle: `${LIBELLES_TYPE[o.type]}${o.reference ? ` ${o.reference}` : ''}`,
      statut: LIBELLES_STATUT_OPERATION[o.statut],
      montantCentimes: o.montantCentimes,
      detail: o.fraisCentimes > 0 ? `Frais ${m(o.fraisCentimes)}` : '',
    });
  }
  for (const d of depots) {
    lignes.push({
      rubrique: 'Dépôt',
      dateHeure: d.dateHeure,
      operateur: d.repartition.map((l) => LIBELLES_OPERATEUR[l.operateur]).join(' + '),
      libelle: `Dépôt en banque${d.reference ? ` ${d.reference}` : ''}`,
      statut: LIBELLES_STATUT_DEPOT[d.statut],
      montantCentimes: d.montantCentimes,
      detail: d.repartition.map((l) => `${LIBELLES_OPERATEUR[l.operateur]} ${m(l.montantCentimes)}`).join(' ; '),
    });
  }
  return lignes;
}

export async function exporterJournee(format: 'csv' | 'pdf', recap: RecapJournee, operations: readonly Operation[], depots: readonly Depot[]): Promise<void> {
  const lignes = construireLignesJournee(recap, operations, depots);
  const base = { colonnes: colonnesExportJournee, lignes, nomFichier: `Journée ${recap.jour}`, objet: `journée du ${formaterJour(recap.jour)}`, filtres: { jour: recap.jour } };
  if (format === 'csv') await exporterCsv(base);
  else await exporterPdf({ ...base, titre: `Journée du ${formaterJour(recap.jour, 'long')}`, sousTitre: `Statut : ${recap.statut === 'cloturee' ? 'clôturée' : 'ouverte'}`, orientation: 'paysage' });
}
