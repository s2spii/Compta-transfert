/**
 * État, validation et conversion du formulaire d'opération (saisie et modification).
 * Tout est sérialisable en JSON pour le brouillon automatique (`useBrouillonFormulaire`).
 */
import { schemaSaisieOperation, type SaisieOperation } from '@/domaine/schemas';
import type { Operateur, Operation, TypeOperation } from '@/domaine/types';

export interface EtatOperation {
  operateur: Operateur | '';
  type: TypeOperation | '';
  montantCentimes: number | null;
  fraisCentimes: number | null;
  commissionCentimes: number | null;
  reference: string;
  mtcn: string;
  client: string;
  commentaire: string;
  /** ISO UTC ; `null` = « maintenant » au moment de l'enregistrement. */
  dateHeure: string | null;
  /** Vide = devise par défaut des paramètres. */
  devise: string;
  statut: 'validee' | 'brouillon';
}

export type ChampOperation = keyof EtatOperation;
export type ErreursOperation = Partial<Record<ChampOperation, string>>;

export const ETAT_VIDE: EtatOperation = {
  operateur: '',
  type: '',
  montantCentimes: null,
  fraisCentimes: null,
  commissionCentimes: null,
  reference: '',
  mtcn: '',
  client: '',
  commentaire: '',
  dateHeure: null,
  devise: '',
  statut: 'validee',
};

export function etatDepuisOperation(op: Operation): EtatOperation {
  return {
    operateur: op.operateur,
    type: op.type,
    montantCentimes: op.montantCentimes,
    fraisCentimes: op.fraisCentimes > 0 ? op.fraisCentimes : null,
    commissionCentimes: op.commissionCentimes > 0 ? op.commissionCentimes : null,
    reference: op.reference ?? '',
    mtcn: op.mtcn ?? '',
    client: op.client ?? '',
    commentaire: op.commentaire ?? '',
    dateHeure: op.dateHeure,
    devise: op.devise,
    statut: op.statut === 'brouillon' ? 'brouillon' : 'validee',
  };
}

/** Vrai si une section « Plus de détails » contient déjà des valeurs (à déplier). */
export function aDesDetails(e: EtatOperation): boolean {
  return Boolean(
    e.fraisCentimes || e.commissionCentimes || e.reference || e.mtcn || e.client || e.commentaire || e.devise || e.statut === 'brouillon',
  );
}

export type ResultatSaisie = { ok: true; saisie: SaisieOperation } | { ok: false; erreurs: ErreursOperation };

const CHAMPS: readonly ChampOperation[] = [
  'operateur',
  'type',
  'montantCentimes',
  'fraisCentimes',
  'commissionCentimes',
  'reference',
  'mtcn',
  'client',
  'commentaire',
  'dateHeure',
  'devise',
  'statut',
];

/**
 * Valide l'état et construit la saisie du repository. En édition, les champs texte vides sont
 * envoyés (`''` efface le champ) et le statut n'est pas transmis.
 */
export function construireSaisie(
  etat: EtatOperation,
  options: { maintenant?: string; edition?: boolean } = {},
): ResultatSaisie {
  const erreurs: ErreursOperation = {};
  if (etat.operateur === '') erreurs.operateur = 'Choisissez un opérateur.';
  if (etat.type === '') erreurs.type = 'Choisissez envoi ou réception.';
  if (etat.montantCentimes === null) erreurs.montantCentimes = 'Saisissez le montant.';

  const texte = (v: string): string | undefined => {
    const t = v.trim();
    return options.edition ? t : t === '' ? undefined : t;
  };

  const brut = {
    dateHeure: etat.dateHeure ?? options.maintenant ?? new Date().toISOString(),
    operateur: etat.operateur === '' ? undefined : etat.operateur,
    type: etat.type === '' ? undefined : etat.type,
    montantCentimes: etat.montantCentimes ?? undefined,
    devise: etat.devise.trim() === '' ? undefined : etat.devise.trim().toUpperCase(),
    fraisCentimes: etat.fraisCentimes ?? (options.edition ? 0 : undefined),
    commissionCentimes: etat.commissionCentimes ?? (options.edition ? 0 : undefined),
    reference: texte(etat.reference),
    mtcn: texte(etat.mtcn),
    client: texte(etat.client),
    commentaire: texte(etat.commentaire),
    ...(options.edition ? {} : { statut: etat.statut }),
  };

  const analyse = schemaSaisieOperation.safeParse(brut);
  if (!analyse.success) {
    for (const probleme of analyse.error.issues) {
      const champ = probleme.path[0];
      if (typeof champ === 'string' && (CHAMPS as readonly string[]).includes(champ)) {
        const cle = champ as ChampOperation;
        // Les erreurs « champ absent » sont déjà formulées ci-dessus.
        erreurs[cle] ??= probleme.message;
      }
    }
  }
  if (Object.keys(erreurs).length > 0 || !analyse.success) return { ok: false, erreurs };
  return { ok: true, saisie: brut as SaisieOperation };
}
