/**
 * Erreurs typées de la couche données, avec messages en français prêts à afficher (toasts).
 *
 * Usage côté UI :
 * ```ts
 * try { await creerOperation(saisie); } catch (e) { toast.erreur(messageErreur(e)); }
 * ```
 */
import type { Jour } from '@/domaine/dates';
import { formaterJour } from '@/domaine/dates';
import type { CodeErreurApi } from '@/domaine/synchro';

export type CodeErreur =
  | 'journee_cloturee'
  | 'validation'
  | 'introuvable'
  | 'conflit_version'
  | 'etat_invalide'
  | 'donnees_existantes'
  | 'reseau'
  | CodeErreurApi;

/** Classe mère : toute erreur métier attendue (à afficher telle quelle à l'utilisateur). */
export class ErreurMetier extends Error {
  readonly code: CodeErreur;

  constructor(code: CodeErreur, message: string) {
    super(message);
    this.name = 'ErreurMetier';
    this.code = code;
  }
}

/** Écriture refusée : la journée est clôturée (D-05, verrou). */
export class ErreurJourneeCloturee extends ErreurMetier {
  readonly jours: Jour[];

  constructor(jours: Jour | readonly Jour[]) {
    const liste = (typeof jours === 'string' ? [jours] : [...jours]).sort();
    super(
      'journee_cloturee',
      liste.length === 1
        ? `La journée du ${formaterJour(liste[0]!)} est clôturée : rouvrez-la pour la modifier.`
        : `Les journées du ${liste.map((j) => formaterJour(j)).join(', ')} sont clôturées : rouvrez-les pour les modifier.`,
    );
    this.name = 'ErreurJourneeCloturee';
    this.jours = liste;
  }

  /** Premier jour concerné. */
  get jour(): Jour {
    return this.jours[0]!;
  }
}

export interface ProblemeValidation {
  /** Chemin du champ (`montantCentimes`, `repartition.0.operateur`…) ; vide si global. */
  chemin: string;
  message: string;
}

/** Données invalides (schéma Zod ou règle métier). */
export class ErreurValidation extends ErreurMetier {
  readonly problemes: ProblemeValidation[];

  constructor(problemes: ProblemeValidation[] | string) {
    const liste = typeof problemes === 'string' ? [{ chemin: '', message: problemes }] : problemes;
    super('validation', liste.map((p) => p.message).join(' ; ') || 'Données invalides');
    this.name = 'ErreurValidation';
    this.problemes = liste;
  }

  /** Messages indexés par chemin de champ (pour afficher les erreurs sous chaque champ). */
  parChamp(): Record<string, string> {
    const resultat: Record<string, string> = {};
    for (const p of this.problemes) resultat[p.chemin] ??= p.message;
    return resultat;
  }
}

/** Enregistrement absent. */
export class ErreurIntrouvable extends ErreurMetier {
  readonly entite: string;
  readonly id: string;

  constructor(entite: string, id: string) {
    super('introuvable', `${entite} introuvable (elle a peut-être été supprimée définitivement).`);
    this.name = 'ErreurIntrouvable';
    this.entite = entite;
    this.id = id;
  }
}

/** L'enregistrement a été modifié entre-temps (autre onglet / autre appareil). */
export class ErreurConflitVersion extends ErreurMetier {
  readonly versionAttendue: number;
  readonly versionActuelle: number;

  constructor(versionAttendue: number, versionActuelle: number) {
    super('conflit_version', 'Cet enregistrement a été modifié entre-temps. Rechargez la page avant de réessayer.');
    this.name = 'ErreurConflitVersion';
    this.versionAttendue = versionAttendue;
    this.versionActuelle = versionActuelle;
  }
}

/** Action impossible dans l'état actuel (ex. purger un élément qui n'est pas dans la corbeille). */
export class ErreurEtatInvalide extends ErreurMetier {
  constructor(message: string) {
    super('etat_invalide', message);
    this.name = 'ErreurEtatInvalide';
  }
}

/** Action refusée car la base contient déjà des données (ex. chargement de la démo). */
export class ErreurDonneesExistantes extends ErreurMetier {
  constructor(message: string) {
    super('donnees_existantes', message);
    this.name = 'ErreurDonneesExistantes';
  }
}

/** Message lisible pour n'importe quelle erreur (métier ou technique). */
export function messageErreur(erreur: unknown): string {
  if (erreur instanceof ErreurMetier) return erreur.message;
  if (erreur instanceof Error && erreur.name === 'QuotaExceededError') {
    return 'Espace de stockage saturé : exportez une sauvegarde puis libérez de la place.';
  }
  return 'Une erreur inattendue est survenue. Vos données n’ont pas été modifiées.';
}
