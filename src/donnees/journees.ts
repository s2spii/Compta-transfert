/**
 * Repository des journées : constatées, clôture, réouverture, verrou.
 *
 * Verrou (D-05) : une journée clôturée est en lecture seule. `verifierJoursModifiables()` est
 * appelée par les repositories d'opérations et de dépôts DANS leur transaction.
 */
import { figerCloture } from '@/domaine/calculs/journee';
import { aujourdhui, formaterJour, type Jour, type Periode } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR } from '@/domaine/operateurs';
import { schemaJournee } from '@/domaine/schemas';
import { nettoyerTexte } from '@/domaine/texte';
import { OPERATEURS, type EvenementJournee, type Journee, type Operateur } from '@/domaine/types';
import { contexteEcriture, ecrireAudit, ecrireOutbox, TABLES_TRACE, validerOuLever, type ContexteEcriture } from './commun';
import { db } from './db';
import { ErreurEtatInvalide, ErreurJourneeCloturee, ErreurValidation } from './erreurs';

/** Longueur minimale de la justification de réouverture. */
export const LONGUEUR_MIN_JUSTIFICATION = 10;

/** Journée par défaut (ouverte, non enregistrée). */
export function journeeParDefaut(jour: Jour, maintenant: string = new Date().toISOString()): Journee {
  return { jour, statut: 'ouverte', balancesConstatees: {}, historique: [], modifieLe: maintenant, version: 0 };
}

/**
 * Journée enregistrée, ou journée ouverte « virtuelle » si elle n'existe pas encore (aucune
 * écriture : utilisable dans `useLiveQuery`). Les écritures la créent à la volée.
 */
export async function obtenirJournee(jour: Jour): Promise<Journee> {
  return (await db.journees.get(jour)) ?? journeeParDefaut(jour);
}

/** Journées enregistrées, éventuellement bornées (jours inclus), triées par jour. */
export async function listerJournees(periode?: Partial<Periode>): Promise<Journee[]> {
  return db.journees
    .where('jour')
    .between(periode?.debut ?? '', periode?.fin ?? '￿', true, true)
    .toArray();
}

/** Journée clôturée postérieure à une écriture (confirmation D-19). */
export interface JourneeClotureeApres {
  jour: Jour;
  /**
   * Vrai si elle porte des montants figés (conservés, l'écart sera signalé) ; faux pour une
   * journée clôturée avant D-19 ou restaurée d'une ancienne sauvegarde (montants recalculés).
   */
  figee: boolean;
}

/**
 * Journées clôturées postérieures à `jour` (triées) : celles dont l'ouverture changerait si une
 * opération ou un dépôt daté de `jour` était créé ou modifié (D-19, confirmation dans l'interface).
 */
export async function journeesClotureesApres(jour: Jour): Promise<JourneeClotureeApres[]> {
  const journees = await db.journees.where('jour').above(jour).toArray();
  return journees.filter((j) => j.statut === 'cloturee').map((j) => ({ jour: j.jour, figee: j.figee !== undefined }));
}

/** Jours des journées clôturées postérieures à `jour` (voir `journeesClotureesApres`). */
export async function joursCloturesApres(jour: Jour): Promise<Jour[]> {
  return (await journeesClotureesApres(jour)).map((j) => j.jour);
}

export async function estJourneeCloturee(jour: Jour): Promise<boolean> {
  return (await db.journees.get(jour))?.statut === 'cloturee';
}

/** Sous-ensemble des jours donnés qui sont clôturés. */
export async function joursClotures(jours: Iterable<Jour>): Promise<Set<Jour>> {
  const uniques = [...new Set(jours)];
  const journees = await db.journees.bulkGet(uniques);
  return new Set(journees.filter((j): j is Journee => j?.statut === 'cloturee').map((j) => j.jour));
}

/**
 * Lève `ErreurJourneeCloturee` si l'un des jours est clôturé. À appeler dans une transaction
 * incluant `db.journees`.
 */
export async function verifierJoursModifiables(jours: Iterable<Jour>): Promise<void> {
  const clotures = await joursClotures(jours);
  if (clotures.size > 0) throw new ErreurJourneeCloturee([...clotures]);
}

async function ecrireJournee(
  ctx: ContexteEcriture,
  avant: Journee,
  apres: Journee,
  action: 'saisie_constatee' | 'cloture' | 'reouverture',
  resume: string,
): Promise<Journee> {
  const valide = validerOuLever(schemaJournee, apres);
  await db.journees.put(valide);
  await ecrireAudit(ctx, { action, entite: 'journee', entiteId: valide.jour, resume, avant, apres: valide });
  await ecrireOutbox(ctx, 'journee', valide.jour, 'upsert', valide.version);
  return valide;
}

function evenement(ctx: ContexteEcriture, action: EvenementJournee['action'], justification?: string): EvenementJournee {
  return { action, le: ctx.maintenant, par: ctx.poste, ...(justification ? { justification } : {}) };
}

/**
 * Enregistre les balances constatées de fin de journée (par opérateur ; `null` retire la valeur).
 * Interdit sur une journée clôturée.
 */
export async function saisirConstatee(
  jour: Jour,
  balances: Partial<Record<Operateur, number | null>>,
  commentaire?: string,
): Promise<Journee> {
  return db.transaction('rw', [db.journees, ...TABLES_TRACE()], async () => {
    const ctx = await contexteEcriture();
    const avant = (await db.journees.get(jour)) ?? journeeParDefaut(jour, ctx.maintenant);
    if (avant.statut === 'cloturee') throw new ErreurJourneeCloturee(jour);
    const constatees = { ...avant.balancesConstatees };
    for (const op of OPERATEURS) {
      const valeur = balances[op];
      if (valeur === null) delete constatees[op];
      else if (valeur !== undefined) constatees[op] = valeur;
    }
    const nouveauCommentaire = commentaire === undefined ? avant.commentaire : nettoyerTexte(commentaire);
    const apres: Journee = {
      ...avant,
      balancesConstatees: constatees,
      historique: [...avant.historique, evenement(ctx, 'saisie_constatee')],
      modifieLe: ctx.maintenant,
      version: avant.version + 1,
    };
    if (nouveauCommentaire === undefined) delete apres.commentaire;
    else apres.commentaire = nouveauCommentaire;
    const detail = OPERATEURS.filter((op) => constatees[op] !== undefined)
      .map((op) => `${LIBELLES_OPERATEUR[op]} ${formaterMontant(constatees[op]!)}`)
      .join(', ');
    return ecrireJournee(ctx, avant, apres, 'saisie_constatee', `Balances constatées du ${formaterJour(jour)} : ${detail || 'aucune'}`);
  });
}

/**
 * Clôture une journée (passée ou du jour). Elle devient en lecture seule et FIGE ses montants
 * (D-19) : ouverture, totaux, clôture calculée par opérateur et globale, paramètres de calcul.
 * L'historique jusqu'à ce jour est lu dans la même transaction (opérations et dépôts inclus) :
 * aucune écriture concurrente ne peut s'intercaler entre le calcul et la clôture.
 */
export async function cloturerJournee(jour: Jour, commentaire?: string): Promise<Journee> {
  return db.transaction('rw', [db.journees, db.operations, db.depots, ...TABLES_TRACE()], async () => {
    const ctx = await contexteEcriture();
    if (jour > aujourdhui(new Date(ctx.maintenant))) {
      throw new ErreurEtatInvalide('Impossible de clôturer une journée dans le futur.');
    }
    const avant = (await db.journees.get(jour)) ?? journeeParDefaut(jour, ctx.maintenant);
    if (avant.statut === 'cloturee') throw new ErreurEtatInvalide(`La journée du ${formaterJour(jour)} est déjà clôturée.`);
    const texte = nettoyerTexte(commentaire);
    const [operations, depots] = await Promise.all([
      db.operations.where('jour').belowOrEqual(jour).toArray(),
      db.depots.where('jour').belowOrEqual(jour).toArray(),
    ]);
    const apres: Journee = {
      ...avant,
      statut: 'cloturee',
      clotureeLe: ctx.maintenant,
      clotureePar: ctx.poste,
      figee: figerCloture(jour, operations, depots, ctx.parametres, ctx.maintenant),
      historique: [...avant.historique, evenement(ctx, 'cloture')],
      modifieLe: ctx.maintenant,
      version: avant.version + 1,
      ...(texte !== undefined ? { commentaire: texte } : {}),
    };
    return ecrireJournee(ctx, avant, apres, 'cloture', `Clôture de la journée du ${formaterJour(jour)}`);
  });
}

/** Rouvre une journée clôturée ; justification obligatoire (≥ 10 caractères), tracée. */
export async function rouvrirJournee(jour: Jour, justification: string): Promise<Journee> {
  const texte = justification.trim();
  if (texte.length < LONGUEUR_MIN_JUSTIFICATION) {
    throw new ErreurValidation([
      {
        chemin: 'justification',
        message: `La justification est obligatoire (${LONGUEUR_MIN_JUSTIFICATION} caractères minimum).`,
      },
    ]);
  }
  return db.transaction('rw', [db.journees, ...TABLES_TRACE()], async () => {
    const ctx = await contexteEcriture();
    const avant = await db.journees.get(jour);
    if (avant?.statut !== 'cloturee') {
      throw new ErreurEtatInvalide(`La journée du ${formaterJour(jour)} n’est pas clôturée.`);
    }
    // Les montants figés de la clôture annulée sont conservés dans l'événement de réouverture.
    const reouverture: EvenementJournee = { ...evenement(ctx, 'reouverture', texte), ...(avant.figee ? { figeeAnterieure: avant.figee } : {}) };
    const apres: Journee = {
      ...avant,
      statut: 'ouverte',
      historique: [...avant.historique, reouverture],
      modifieLe: ctx.maintenant,
      version: avant.version + 1,
    };
    delete apres.clotureeLe;
    delete apres.clotureePar;
    delete apres.figee;
    return ecrireJournee(ctx, avant, apres, 'reouverture', `Réouverture de la journée du ${formaterJour(jour)} : ${texte}`);
  });
}
