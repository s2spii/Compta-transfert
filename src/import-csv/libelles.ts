/**
 * Libellés des champs d'import, pour l'assistant et l'éditeur de profils.
 */
import type { ChampImport } from '@/domaine/types';

export const LIBELLES_CHAMPS_IMPORT: Readonly<Record<ChampImport, string>> = {
  dateHeure: 'Date et heure',
  date: 'Date',
  heure: 'Heure',
  operateur: 'Opérateur',
  type: 'Type (envoi ou réception)',
  montant: 'Montant',
  devise: 'Devise',
  frais: 'Frais',
  commission: 'Commission',
  reference: 'Référence',
  mtcn: 'MTCN',
  client: 'Client',
  commentaire: 'Commentaire',
  statut: 'Statut (payée, annulée…)',
};

/** Champs facultatifs, dans l'ordre d'affichage. */
export const CHAMPS_FACULTATIFS: readonly ChampImport[] = ['frais', 'commission', 'devise', 'mtcn', 'reference', 'client', 'commentaire', 'statut'];
