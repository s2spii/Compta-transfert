/**
 * Colonnes d'export standard (CSV et PDF) : opérations, dépôts, journal de balance,
 * récapitulatif de journée.
 */
import type { Mouvement } from '@/domaine/calculs/balances';
import type { RecapJournee, RecapOperateurJournee } from '@/domaine/calculs/journee';
import {
  LIBELLES_OPERATEUR,
  LIBELLES_STATUT_DEPOT,
  LIBELLES_STATUT_OPERATION,
  LIBELLES_TYPE,
  OPERATEURS_ORDONNES,
} from '@/domaine/operateurs';
import type { Depot, Operateur, Operation } from '@/domaine/types';
import type { ColonneExport } from './csv';

export const colonnesOperations: ColonneExport<Operation>[] = [
  { entete: 'Date et heure', type: 'dateHeure', valeur: (o) => o.dateHeure },
  { entete: 'Opérateur', valeur: (o) => LIBELLES_OPERATEUR[o.operateur] },
  { entete: 'Type', valeur: (o) => LIBELLES_TYPE[o.type] },
  { entete: 'Statut', valeur: (o) => LIBELLES_STATUT_OPERATION[o.statut] },
  { entete: 'Montant', type: 'montant', valeur: (o) => o.montantCentimes },
  { entete: 'Devise', valeur: (o) => o.devise },
  { entete: 'Frais', type: 'montant', valeur: (o) => o.fraisCentimes },
  { entete: 'Commission', type: 'montant', valeur: (o) => o.commissionCentimes },
  { entete: 'MTCN', valeur: (o) => o.mtcn },
  { entete: 'Référence', valeur: (o) => o.reference },
  { entete: 'Client', valeur: (o) => o.client },
  { entete: 'Commentaire', valeur: (o) => o.commentaire },
  { entete: 'Motif d’annulation', valeur: (o) => o.motifAnnulation },
  { entete: 'Poste', valeur: (o) => o.creePar },
  { entete: 'Identifiant', valeur: (o) => o.id },
];

/** Sous-ensemble compact pour un PDF portrait. */
export const colonnesOperationsPdf: ColonneExport<Operation>[] = colonnesOperations.filter((c) =>
  ['Date et heure', 'Opérateur', 'Type', 'Statut', 'Montant', 'Frais', 'MTCN', 'Client'].includes(c.entete),
);

const partDepot = (d: Depot, op: Operateur) => d.repartition.find((l) => l.operateur === op)?.montantCentimes ?? 0;

export const colonnesDepots: ColonneExport<Depot>[] = [
  { entete: 'Date et heure', type: 'dateHeure', valeur: (d) => d.dateHeure },
  { entete: 'Montant', type: 'montant', valeur: (d) => d.montantCentimes },
  { entete: 'Devise', valeur: (d) => d.devise },
  ...OPERATEURS_ORDONNES.map(
    (op): ColonneExport<Depot> => ({ entete: `Part ${op}`, type: 'montant', valeur: (d) => partDepot(d, op) }),
  ),
  { entete: 'Référence', valeur: (d) => d.reference },
  { entete: 'Banque', valeur: (d) => d.banque },
  { entete: 'Compte', valeur: (d) => d.compteMasque },
  { entete: 'Statut', valeur: (d) => LIBELLES_STATUT_DEPOT[d.statut] },
  { entete: 'Commentaire', valeur: (d) => d.commentaire },
  { entete: 'Motif d’annulation', valeur: (d) => d.motifAnnulation },
  { entete: 'Identifiant', valeur: (d) => d.id },
];

const LIBELLES_NATURE: Record<Mouvement['nature'], string> = { ENVOI: 'Envoi', RECEPTION: 'Réception', DEPOT: 'Dépôt' };

export const colonnesJournalBalance: ColonneExport<Mouvement>[] = [
  { entete: 'Date et heure', type: 'dateHeure', valeur: (m) => m.horodatage },
  { entete: 'Opérateur', valeur: (m) => LIBELLES_OPERATEUR[m.operateur] },
  { entete: 'Nature', valeur: (m) => LIBELLES_NATURE[m.nature] },
  { entete: 'Référence', valeur: (m) => m.reference },
  { entete: 'Montant', type: 'montant', valeur: (m) => m.montantCentimes },
  { entete: 'Variation', type: 'montant', valeur: (m) => m.variationCentimes },
  { entete: 'Balance opérateur après', type: 'montant', valeur: (m) => m.balanceApresCentimes },
  { entete: 'Balance globale après', type: 'montant', valeur: (m) => m.balanceGlobaleApresCentimes },
];

/**
 * Ligne de récapitulatif : un opérateur ou le total. Revue #15 : les colonnes s'additionnent —
 * ouverture + envois + part des frais − réceptions − dépôts déduits = clôture calculée.
 */
export interface LigneRecapJournee extends RecapOperateurJournee {
  libelle: string;
  /** Part des frais intégrée à la balance (D-05.5) : impact des envois − principal. */
  partFraisCentimes: number;
  /** Dépôts qui réduisent la balance (0 si `depotsReduisentBalance` est désactivé, D-05.6). */
  depotsDeduitsCentimes: number;
}

export function lignesRecapJournee(recap: RecapJournee): LigneRecapJournee[] {
  const ligne = (r: RecapOperateurJournee, libelle: string): LigneRecapJournee => ({
    ...r,
    libelle,
    partFraisCentimes: r.envois.impactBalanceCentimes - r.envois.totalCentimes,
    depotsDeduitsCentimes: recap.depotsReduisentBalance ? r.depots.totalCentimes : 0,
  });
  return [...OPERATEURS_ORDONNES.map((op) => ligne(recap.parOperateur[op], LIBELLES_OPERATEUR[op])), ligne(recap.global, 'Total')];
}

export const colonnesRecapJournee: ColonneExport<LigneRecapJournee>[] = [
  { entete: 'Opérateur', valeur: (l) => l.libelle },
  { entete: 'Ouverture', type: 'montant', valeur: (l) => l.ouvertureCentimes },
  { entete: 'Envois (nombre)', type: 'nombre', valeur: (l) => l.envois.nombre },
  { entete: 'Envois', type: 'montant', valeur: (l) => l.envois.totalCentimes },
  { entete: 'Frais', type: 'montant', valeur: (l) => l.envois.fraisCentimes },
  { entete: 'Part des frais dans la balance', type: 'montant', valeur: (l) => l.partFraisCentimes },
  { entete: 'Réceptions (nombre)', type: 'nombre', valeur: (l) => l.receptions.nombre },
  { entete: 'Réceptions', type: 'montant', valeur: (l) => l.receptions.totalCentimes },
  { entete: 'Dépôts', type: 'montant', valeur: (l) => l.depots.totalCentimes },
  { entete: 'Dépôts déduits de la balance', type: 'montant', valeur: (l) => l.depotsDeduitsCentimes },
  { entete: 'Clôture calculée', type: 'montant', valeur: (l) => l.clotureCalculeeCentimes },
  { entete: 'Constatée', type: 'montant', valeur: (l) => l.constateeCentimes },
  { entete: 'Écart', type: 'montant', valeur: (l) => l.ecartCentimes },
];
