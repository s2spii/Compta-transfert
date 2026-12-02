/**
 * Outils purs de l'écran d'audit : liens vers les entités, libellés, lecture/écriture de l'URL.
 */
import { chemins } from '@/chemins';
import type { AuditEntree, ActionAudit, EntiteAudit } from '@/domaine/types';
import { ACTIONS_AUDIT, ENTITES_AUDIT } from '@/domaine/types';
import type { FiltresAudit } from '@/donnees/audit';
import { estJourValide } from '@/domaine/dates';

export const LIBELLES_ACTION_AUDIT: Record<ActionAudit, string> = {
  creation: 'Création',
  modification: 'Modification',
  validation: 'Validation',
  annulation: 'Annulation',
  suppression: 'Mise à la corbeille',
  restauration: 'Restauration',
  purge: 'Suppression définitive',
  import: 'Import',
  validation_import: 'Validation d’import',
  annulation_import: 'Annulation d’import',
  export: 'Export',
  cloture: 'Clôture',
  reouverture: 'Réouverture',
  saisie_constatee: 'Balance constatée',
  parametres: 'Paramètres',
  sauvegarde: 'Sauvegarde',
  restauration_sauvegarde: 'Restauration de sauvegarde',
  verrouillage: 'Verrouillage',
  refigeage: 'Montants figés recalculés',
  conflit_synchro: 'Conflit de synchronisation',
  synchronisation: 'Synchronisation',
};

export const LIBELLES_ENTITE_AUDIT: Record<EntiteAudit, string> = {
  operation: 'Opération',
  depot: 'Dépôt',
  journee: 'Journée',
  import: 'Import',
  profil_import: 'Profil d’import',
  parametres: 'Paramètres',
  systeme: 'Système',
  synchronisation: 'Synchronisation',
};

/** Lien vers l'écran de l'entité d'une entrée, si elle en a un. */
export function lienEntite(entree: Pick<AuditEntree, 'entite' | 'entiteId'>): string | null {
  const { entite, entiteId } = entree;
  if (!entiteId) return null;
  if (entite === 'operation') return chemins.operation(entiteId);
  if (entite === 'depot') return chemins.depot(entiteId);
  if (entite === 'journee' && estJourValide(entiteId)) return chemins.journee(entiteId);
  if (entite === 'import') return chemins.imports;
  return null;
}

export interface FiltresAuditUrl {
  debut: string;
  fin: string;
  action: string;
  entite: string;
  poste: string;
  q: string;
}

export function filtresDepuisUrl(params: URLSearchParams): FiltresAuditUrl {
  const lire = (cle: string) => params.get(cle) ?? '';
  const action = lire('action');
  const entite = lire('entite');
  return {
    debut: estJourValide(lire('debut')) ? lire('debut') : '',
    fin: estJourValide(lire('fin')) ? lire('fin') : '',
    action: (ACTIONS_AUDIT as readonly string[]).includes(action) ? action : '',
    entite: (ENTITES_AUDIT as readonly string[]).includes(entite) ? entite : '',
    poste: lire('poste'),
    q: lire('q'),
  };
}

export function filtresVersUrl(f: FiltresAuditUrl): URLSearchParams {
  const p = new URLSearchParams();
  for (const [cle, valeur] of Object.entries(f as unknown as Record<string, string>)) if (valeur !== '') p.set(cle, valeur);
  return p;
}

export function filtresVersRequete(f: FiltresAuditUrl): FiltresAudit {
  return {
    debut: f.debut || undefined,
    fin: f.fin || undefined,
    actions: f.action ? [f.action as ActionAudit] : undefined,
    entites: f.entite ? [f.entite as EntiteAudit] : undefined,
    texte: f.q || undefined,
    poste: f.poste || undefined,
  };
}
