/**
 * Lecture de l'historique d'une opération depuis le journal d'audit : traduit les valeurs
 * avant / après en changements lisibles (« Montant : 100,00 € → 120,00 € »).
 */
import { formaterDateHeure } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR, LIBELLES_STATUT_OPERATION, LIBELLES_TYPE, estOperateur } from '@/domaine/operateurs';
import type { AuditEntree } from '@/domaine/types';

export interface Changement {
  champ: string;
  avant: string;
  apres: string;
}

type Dictionnaire = Record<string, unknown>;

const LIBELLES_CHAMPS: Record<string, string> = {
  dateHeure: 'Date et heure',
  operateur: 'Opérateur',
  type: 'Type',
  montantCentimes: 'Montant',
  devise: 'Devise',
  fraisCentimes: 'Frais',
  commissionCentimes: 'Commission',
  reference: 'Référence',
  mtcn: 'MTCN',
  client: 'Client',
  statut: 'Statut',
  motifAnnulation: 'Motif d’annulation',
  commentaire: 'Commentaire',
  supprimeLe: 'Suppression',
};

const MONTANTS = new Set(['montantCentimes', 'fraisCentimes', 'commissionCentimes']);

function estDictionnaire(v: unknown): v is Dictionnaire {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function lisible(champ: string, valeur: unknown, devise: string): string {
  if (valeur === undefined || valeur === null || valeur === '') return '—';
  if (MONTANTS.has(champ) && typeof valeur === 'number') return formaterMontant(valeur, devise);
  if (champ === 'dateHeure' && typeof valeur === 'string') return formaterDateHeure(valeur);
  if (champ === 'supprimeLe' && typeof valeur === 'string') return `Dans la corbeille (${formaterDateHeure(valeur)})`;
  if (champ === 'operateur' && typeof valeur === 'string' && estOperateur(valeur)) return LIBELLES_OPERATEUR[valeur];
  if (champ === 'type' && (valeur === 'ENVOI' || valeur === 'RECEPTION')) return LIBELLES_TYPE[valeur];
  if (champ === 'statut' && (valeur === 'brouillon' || valeur === 'validee' || valeur === 'annulee')) return LIBELLES_STATUT_OPERATION[valeur];
  return typeof valeur === 'string' || typeof valeur === 'number' || typeof valeur === 'boolean' ? String(valeur) : JSON.stringify(valeur);
}

/** Champs de saisie qui ont changé entre deux états d'une opération (méta et dérivés ignorés). */
export function decrireChangements(avant: unknown, apres: unknown): Changement[] {
  if (!estDictionnaire(avant) || !estDictionnaire(apres)) return [];
  const devise = typeof apres.devise === 'string' ? apres.devise : 'EUR';
  const changements: Changement[] = [];
  for (const [champ, libelle] of Object.entries(LIBELLES_CHAMPS)) {
    const a = avant[champ] ?? null;
    const b = apres[champ] ?? null;
    if (a !== b) changements.push({ champ: libelle, avant: lisible(champ, a, devise), apres: lisible(champ, b, devise) });
  }
  return changements;
}

export interface LigneHistorique {
  id: string;
  quand: string;
  qui: string;
  resume: string;
  changements: Changement[];
}

export function versLignesHistorique(entrees: readonly AuditEntree[]): LigneHistorique[] {
  return entrees
    .map((e) => ({
      id: e.id,
      quand: e.horodatage,
      qui: e.poste,
      resume: e.resume,
      // La création et la purge ne montrent pas tout le contenu : le résumé suffit.
      changements: e.action === 'creation' || e.action === 'purge' ? [] : decrireChangements(e.avant, e.apres),
    }))
    .reverse();
}
