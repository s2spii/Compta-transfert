/**
 * Détection des alertes (D-07) : fonction pure, appelée par le tableau de bord.
 *
 * Les identifiants sont stables (`type:clé`) pour permettre à l'UI de masquer une alerte.
 */
import { calculerBalances, indexBalancesParJour, type IndexBalancesParJour } from './calculs/balances';
import { aujourdhui, formaterDateHeure, formaterJour, type Jour } from './dates';
import { trouverPairesDoublons } from './doublons';
import { formaterMontant } from './montants';
import { LIBELLES_OPERATEUR, LIBELLES_TYPE } from './operateurs';
import { deviseGeree } from './parametres';
import { OPERATEURS, type Depot, type ImportLot, type Journee, type Operation, type Parametres } from './types';

export const NIVEAUX_ALERTE = ['critique', 'attention', 'info'] as const;
export type NiveauAlerte = (typeof NIVEAUX_ALERTE)[number];

export const TYPES_ALERTE = [
  'ecart_rapprochement',
  'doublon_potentiel',
  'operation_incoherente',
  'solde_negatif',
  'import_erreurs',
  'journee_non_cloturee',
  'sauvegarde_ancienne',
  'cloture_modifiee',
] as const;
export type TypeAlerte = (typeof TYPES_ALERTE)[number];

export const LIBELLES_TYPE_ALERTE: Readonly<Record<TypeAlerte, string>> = {
  ecart_rapprochement: 'Écart de rapprochement',
  doublon_potentiel: 'Doublon potentiel',
  operation_incoherente: 'Opération incohérente',
  solde_negatif: 'Solde négatif',
  import_erreurs: 'Import à vérifier',
  journee_non_cloturee: 'Journée non clôturée',
  sauvegarde_ancienne: 'Sauvegarde',
  cloture_modifiee: 'Journée clôturée modifiée',
};

export interface Alerte {
  /** Stable : `type:clé`. */
  id: string;
  niveau: NiveauAlerte;
  type: TypeAlerte;
  message: string;
  /** Route de l'application où traiter l'alerte. */
  lien?: string;
  /** Identifiants concernés (opérations, jours, lots…). */
  entiteIds?: string[];
}

export interface ContexteAlertes {
  maintenant: Date;
  parametres: Parametres;
  /** Toutes les opérations (la fonction ignore elle-même supprimées / annulées selon la règle). */
  operations: readonly Operation[];
  depots: readonly Depot[];
  journees: readonly Journee[];
  lotsImport: readonly ImportLot[];
}

const UN_JOUR_MS = 24 * 60 * 60 * 1000;

/** Index des balances par jour, calculé une fois par contexte (écarts et clôtures modifiées). */
const indexParContexte = new WeakMap<ContexteAlertes, IndexBalancesParJour>();
function indexPour(ctx: ContexteAlertes): IndexBalancesParJour {
  let index = indexParContexte.get(ctx);
  if (!index) {
    index = indexBalancesParJour(ctx.operations, ctx.depots, ctx.parametres);
    indexParContexte.set(ctx, index);
  }
  return index;
}

function descriptionOperation(op: Operation): string {
  return `${LIBELLES_OPERATEUR[op.operateur]}, ${LIBELLES_TYPE[op.type].toLowerCase()} du ${formaterDateHeure(op.dateHeure)} (${formaterMontant(op.montantCentimes, op.devise)})`;
}

function alertesOperations(ctx: ContexteAlertes): Alerte[] {
  const { parametres, maintenant } = ctx;
  const alertes: Alerte[] = [];
  const brouillonsAnciens: Operation[] = [];
  const devise = deviseGeree(parametres);

  for (const op of ctx.operations) {
    if (op.supprimeLe !== null || op.statut === 'annulee') continue;
    const raisons: string[] = [];
    let niveau: NiveauAlerte = 'attention';
    if (op.montantCentimes <= 0) {
      raisons.push('montant nul ou négatif');
      niveau = 'critique';
    } else if (op.montantCentimes > parametres.seuilMontantInhabituelCentimes) {
      raisons.push(`montant inhabituel (> ${formaterMontant(parametres.seuilMontantInhabituelCentimes)})`);
    }
    if (new Date(op.dateHeure).getTime() > maintenant.getTime()) raisons.push('date dans le futur');
    if (op.fraisCentimes > op.montantCentimes) raisons.push('frais supérieurs au montant');
    if (op.devise !== devise) raisons.push(`devise ${op.devise} non gérée (exclue de la balance)`);
    if (op.statut === 'brouillon' && maintenant.getTime() - new Date(op.creeLe).getTime() > UN_JOUR_MS) {
      brouillonsAnciens.push(op);
    }
    if (raisons.length > 0) {
      alertes.push({
        id: `operation_incoherente:${op.id}`,
        niveau,
        type: 'operation_incoherente',
        message: `${descriptionOperation(op)} : ${raisons.join(' ; ')}.`,
        lien: `/operations/${op.id}`,
        entiteIds: [op.id],
      });
    }
  }

  if (brouillonsAnciens.length > 0) {
    brouillonsAnciens.sort((a, b) => (a.creeLe < b.creeLe ? -1 : a.creeLe > b.creeLe ? 1 : 0));
    const n = brouillonsAnciens.length;
    alertes.push({
      id: 'operation_incoherente:brouillons',
      niveau: 'attention',
      type: 'operation_incoherente',
      message:
        n === 1
          ? '1 opération en brouillon depuis plus de 24 h : validez-la ou supprimez-la.'
          : `${n} opérations en brouillon depuis plus de 24 h : validez-les ou supprimez-les.`,
      lien: '/operations?statut=brouillon',
      entiteIds: brouillonsAnciens.map((o) => o.id),
    });
  }
  return alertes;
}

function alertesSoldes(ctx: ContexteAlertes): Alerte[] {
  const balances = calculerBalances(ctx.operations, ctx.depots, ctx.parametres);
  const seuil = ctx.parametres.seuilSoldeNegatifCentimes;
  return OPERATEURS.filter((op) => balances.parOperateurCentimes[op] < -seuil).map((op) => ({
    id: `solde_negatif:${op}`,
    niveau: 'attention' as const,
    type: 'solde_negatif' as const,
    message: `Balance ${LIBELLES_OPERATEUR[op]} négative : ${formaterMontant(balances.parOperateurCentimes[op])} (seuil : ${formaterMontant(-seuil)}).`,
    lien: '/balances',
    entiteIds: [op],
  }));
}

function alertesEcarts(ctx: ContexteAlertes): Alerte[] {
  const avecConstatees = ctx.journees.filter((j) => Object.keys(j.balancesConstatees).length > 0);
  if (avecConstatees.length === 0) return [];
  const index = indexPour(ctx);
  const tolerance = ctx.parametres.toleranceEcartCentimes;
  const alertes: Alerte[] = [];
  for (const journee of avecConstatees) {
    // D-19 : une journée clôturée figée se rapproche de sa clôture figée, pas du recalcul.
    const figee = journee.statut === 'cloturee' ? journee.figee : undefined;
    const calculees = index.finDeJour(journee.jour).parOperateurCentimes;
    const details: string[] = [];
    for (const op of OPERATEURS) {
      const constatee = journee.balancesConstatees[op];
      if (constatee === undefined) continue;
      const ecart = constatee - (figee ? figee.parOperateur[op].clotureCalculeeCentimes : calculees[op]);
      if (Math.abs(ecart) > tolerance) {
        details.push(`${LIBELLES_OPERATEUR[op]} ${formaterMontant(ecart, 'EUR', { signe: 'toujours' })}`);
      }
    }
    if (details.length > 0) {
      alertes.push({
        id: `ecart_rapprochement:${journee.jour}`,
        niveau: 'critique',
        type: 'ecart_rapprochement',
        message: `Écart de rapprochement le ${formaterJour(journee.jour)} : ${details.join(', ')}.`,
        lien: `/journee/${journee.jour}`,
        entiteIds: [journee.jour],
      });
    }
  }
  return alertes;
}

/** Au-delà, les journées clôturées modifiées sont regroupées en une seule alerte. */
const MAX_ALERTES_CLOTURE_MODIFIEE = 3;

/**
 * D-19 : journées clôturées dont le recalcul actuel diffère des montants figés à la clôture
 * (écriture antérieure, paramètre de calcul modifié…). Niveau « attention », lien vers la journée.
 *
 * Revue K (défaut n° 5) : seul un MONTANT différent compte (un paramètre modifié sans effet
 * chiffré ne produit pas d'alerte). Sont comparées, par opérateur, l'ouverture et la clôture
 * calculée (index en O(log n) par journée) : les totaux du jour d'une journée clôturée ne peuvent
 * changer qu'avec un paramètre, ce qui change aussi la clôture calculée.
 */
function alertesCloturesModifiees(ctx: ContexteAlertes): Alerte[] {
  const figees = ctx.journees.filter((j) => j.statut === 'cloturee' && j.figee !== undefined);
  if (figees.length === 0) return [];
  const index = indexPour(ctx);
  const touchees: { jour: Jour; details: string[]; totalCentimes: number }[] = [];
  for (const journee of figees) {
    const figee = journee.figee!;
    const calculees = index.finDeJour(journee.jour).parOperateurCentimes;
    const ouvertures = index.ouverture(journee.jour).parOperateurCentimes;
    const details: string[] = [];
    let totalCentimes = 0;
    for (const op of OPERATEURS) {
      const ecart = calculees[op] - figee.parOperateur[op].clotureCalculeeCentimes;
      const ecartOuverture = ouvertures[op] - figee.parOperateur[op].ouvertureCentimes;
      if (ecart !== 0) {
        totalCentimes += ecart;
        details.push(`${LIBELLES_OPERATEUR[op]} ${formaterMontant(ecart, 'EUR', { signe: 'toujours' })}`);
      } else if (ecartOuverture !== 0) {
        details.push(`${LIBELLES_OPERATEUR[op]} : ouverture ${formaterMontant(ecartOuverture, 'EUR', { signe: 'toujours' })}, clôture inchangée`);
      }
    }
    if (details.length > 0) touchees.push({ jour: journee.jour, details, totalCentimes });
  }
  if (touchees.length === 0) return [];
  touchees.sort((a, b) => (a.jour < b.jour ? -1 : a.jour > b.jour ? 1 : 0));
  if (touchees.length > MAX_ALERTES_CLOTURE_MODIFIEE) {
    const premier = touchees[0]!;
    return [
      {
        id: 'cloture_modifiee:groupe',
        niveau: 'attention',
        type: 'cloture_modifiee',
        message: `${touchees.length} journées clôturées ont changé depuis leur clôture (la plus ancienne : ${formaterJour(premier.jour)}, ${premier.details.join(', ')}) : une opération ou un dépôt antérieur, ou un paramètre de calcul, a été modifié.`,
        lien: `/journee/${premier.jour}`,
        entiteIds: touchees.map((t) => t.jour),
      },
    ];
  }
  return touchees.map((t) => ({
    id: `cloture_modifiee:${t.jour}`,
    niveau: 'attention' as const,
    type: 'cloture_modifiee' as const,
    message: `La journée clôturée du ${formaterJour(t.jour)} a changé depuis sa clôture : écart de ${formaterMontant(t.totalCentimes, 'EUR', { signe: 'toujours' })} (${t.details.join(', ')}). Une opération ou un dépôt antérieur, ou un paramètre de calcul, a été modifié.`,
    lien: `/journee/${t.jour}`,
    entiteIds: [t.jour],
  }));
}

function alertesImports(ctx: ContexteAlertes): Alerte[] {
  const alertes: Alerte[] = [];
  for (const lot of ctx.lotsImport) {
    if (lot.statut === 'annule') continue;
    const morceaux: string[] = [];
    const erreurs = lot.rapport.erreurs;
    if (erreurs > 0) morceaux.push(erreurs === 1 ? '1 ligne en erreur' : `${erreurs} lignes en erreur`);
    if (lot.statut === 'brouillon') morceaux.push('resté en brouillon : validez-le ou annulez-le');
    if (morceaux.length === 0) continue;
    alertes.push({
      id: `import_erreurs:${lot.id}`,
      niveau: erreurs > 0 ? 'attention' : 'info',
      type: 'import_erreurs',
      message: `Import « ${lot.nomFichier} » : ${morceaux.join(', ')}.`,
      lien: '/imports',
      entiteIds: [lot.id],
    });
  }
  return alertes;
}

function alertesDoublons(ctx: ContexteAlertes): Alerte[] {
  const paires = trouverPairesDoublons(ctx.operations, ctx.parametres);
  const parId = new Map(ctx.operations.map((o) => [o.id, o]));
  const alertes: Alerte[] = paires.map(({ niveau, ids }) => {
    const a = parId.get(ids[0])!;
    const b = parId.get(ids[1])!;
    const message =
      niveau === 'fort'
        ? `Même référence saisie deux fois chez ${LIBELLES_OPERATEUR[a.operateur]} (${a.mtcn ?? a.reference ?? ''}) : ${formaterDateHeure(a.dateHeure)} et ${formaterDateHeure(b.dateHeure)}.`
        : `Deux opérations ${LIBELLES_OPERATEUR[a.operateur]} identiques à quelques minutes d’intervalle (${formaterMontant(a.montantCentimes, a.devise)}, ${formaterDateHeure(a.dateHeure)}).`;
    return {
      id: `doublon_potentiel:${ids[0]}:${ids[1]}`,
      niveau: niveau === 'fort' ? ('critique' as const) : ('attention' as const),
      type: 'doublon_potentiel' as const,
      message,
      lien: `/operations/${ids[0]}`,
      entiteIds: [...ids],
    };
  });
  // D-17 : marque posée à l'import (`doublonPotentielDe`), même hors de la fenêtre de détection.
  const dejaSignalees = new Set(paires.map(({ ids }) => [...ids].sort().join(':')));
  const active = (o: Operation | undefined): o is Operation => o !== undefined && o.supprimeLe === null && o.statut !== 'annulee';
  for (const op of ctx.operations) {
    if (!op.doublonPotentielDe || !active(op)) continue;
    const original = parId.get(op.doublonPotentielDe);
    if (!active(original)) continue;
    const cle = [op.id, original.id].sort().join(':');
    if (dejaSignalees.has(cle)) continue;
    dejaSignalees.add(cle);
    alertes.push({
      id: `doublon_potentiel:${op.id}:${original.id}`,
      niveau: 'attention',
      type: 'doublon_potentiel',
      message: `${descriptionOperation(op)} : marquée à l’import comme doublon possible de l’opération du ${formaterDateHeure(original.dateHeure)}.`,
      lien: `/operations/${op.id}`,
      entiteIds: [op.id, original.id],
    });
  }
  return alertes;
}

function alertesJourneesNonCloturees(ctx: ContexteAlertes): Alerte[] {
  const jourCourant = aujourdhui(ctx.maintenant);
  const cloturees = new Set(ctx.journees.filter((j) => j.statut === 'cloturee').map((j) => j.jour));
  const jours = new Set<Jour>();
  for (const op of ctx.operations) {
    if (op.supprimeLe === null && op.jour < jourCourant && !cloturees.has(op.jour)) jours.add(op.jour);
  }
  if (jours.size === 0) return [];
  const tries = [...jours].sort();
  const plusAncien = tries[0]!;
  return [
    {
      id: 'journee_non_cloturee',
      niveau: 'info',
      type: 'journee_non_cloturee',
      message:
        tries.length === 1
          ? `La journée du ${formaterJour(plusAncien)} n’est pas clôturée.`
          : `${tries.length} journées passées ne sont pas clôturées (la plus ancienne : ${formaterJour(plusAncien)}).`,
      lien: `/journee/${plusAncien}`,
      entiteIds: tries,
    },
  ];
}

function alertesSauvegarde(ctx: ContexteAlertes): Alerte[] {
  const derniere = ctx.parametres.derniereSauvegardeLe;
  const lien = '/parametres';
  if (derniere === null) {
    if (ctx.operations.length === 0 && ctx.depots.length === 0) return [];
    return [
      {
        id: 'sauvegarde_ancienne',
        niveau: 'attention',
        type: 'sauvegarde_ancienne',
        message: 'Aucune sauvegarde externe n’a encore été faite : exportez une sauvegarde depuis les paramètres.',
        lien,
      },
    ];
  }
  const jours = Math.floor((ctx.maintenant.getTime() - new Date(derniere).getTime()) / UN_JOUR_MS);
  if (jours <= ctx.parametres.rappelSauvegardeJours) return [];
  return [
    {
      id: 'sauvegarde_ancienne',
      niveau: 'attention',
      type: 'sauvegarde_ancienne',
      message: `Dernière sauvegarde il y a ${jours} jours : pensez à exporter une sauvegarde.`,
      lien,
    },
  ];
}

/** Toutes les alertes, triées par gravité puis par type. */
export function detecterAlertes(contexte: ContexteAlertes): Alerte[] {
  const alertes = [
    ...alertesEcarts(contexte),
    ...alertesDoublons(contexte),
    ...alertesOperations(contexte),
    ...alertesSoldes(contexte),
    ...alertesImports(contexte),
    ...alertesJourneesNonCloturees(contexte),
    ...alertesSauvegarde(contexte),
    ...alertesCloturesModifiees(contexte),
  ];
  return alertes.sort(
    (a, b) =>
      NIVEAUX_ALERTE.indexOf(a.niveau) - NIVEAUX_ALERTE.indexOf(b.niveau) ||
      TYPES_ALERTE.indexOf(a.type) - TYPES_ALERTE.indexOf(b.type),
  );
}
