/**
 * Étape 5 du pipeline (D-09), seconde partie : valeurs textuelles → champs typés d'une opération.
 *
 * - dates selon `formatDate` (date et heure éventuellement dans deux colonnes) ;
 * - montants via `parserMontant` et le séparateur décimal du profil ;
 * - type via `valeursType` (puis mots usuels), ou selon le signe (`typeSelonSigne`) ;
 * - opérateur fixe du profil, sinon colonne + `valeursOperateur` (puis noms usuels).
 *
 * La conversion ne juge pas : un échec est consigné dans `erreurs`, et ce sont les règles de
 * validation (`validation/regles.ts`) qui décident de l'erreur ou de l'avertissement.
 */
import { parserMontant } from '@/domaine/montants';
import { OPERATEURS, TYPES_OPERATION, type Operateur, type TypeOperation } from '@/domaine/types';
import { formatDateLisible, parserDateImport, parserHeure } from './dates';
import { normaliserCle } from './mapping';
import type { ChampConverti, ConfigurationImport, LigneConvertie, ValeursChamps } from './types';

/** Mots reconnus même s'ils ne figurent pas dans le profil. */
const TYPES_USUELS: Readonly<Record<TypeOperation, readonly string[]>> = {
  ENVOI: ['envoi', 'envoye', 'envoi d argent', 'send', 'sent', 'sending'],
  RECEPTION: ['reception', 'recu', 'retrait', 'paiement', 'paye', 'receive', 'received', 'pay', 'paid', 'payout', 'pay out'],
};

const OPERATEURS_USUELS: Readonly<Record<Operateur, readonly string[]>> = {
  WU: ['wu', 'western union', 'westernunion', 'western'],
  RIA: ['ria', 'ria money transfer', 'ria financial'],
  MG: ['mg', 'moneygram', 'money gram', 'mgi'],
};

function correspond(valeur: string, candidats: readonly string[] | undefined): boolean {
  if (!candidats) return false;
  const cle = normaliserCle(valeur);
  return cle !== '' && candidats.some((c) => normaliserCle(c) === cle);
}

/** Type correspondant à une valeur : valeurs du profil d'abord, puis mots usuels ; `null` sinon. */
export function reconnaitreType(valeur: string, valeursType: ConfigurationImport['valeursType']): TypeOperation | null {
  for (const type of TYPES_OPERATION) if (correspond(valeur, valeursType[type])) return type;
  for (const type of TYPES_OPERATION) if (correspond(valeur, TYPES_USUELS[type])) return type;
  return null;
}

/** Opérateur correspondant à une valeur : valeurs du profil d'abord, puis noms usuels ; `null` sinon. */
export function reconnaitreOperateur(valeur: string, valeursOperateur: ConfigurationImport['valeursOperateur']): Operateur | null {
  for (const op of OPERATEURS) if (correspond(valeur, valeursOperateur?.[op])) return op;
  for (const op of OPERATEURS) if (correspond(valeur, OPERATEURS_USUELS[op])) return op;
  return null;
}

/** Code devise ISO 4217 en majuscules (« € » → EUR) ; `null` si ce n'est pas un code à 3 lettres. */
export function normaliserDevise(valeur: string): string | null {
  const v = valeur.trim().toUpperCase();
  if (v === '€') return 'EUR';
  return /^[A-Z]{3}$/.test(v) ? v : null;
}

export interface ResultatConversion {
  convertie: LigneConvertie;
  erreurs: Partial<Record<ChampConverti, string>>;
}

function convertirDate(valeurs: ValeursChamps, config: ConfigurationImport, reference: Date): { iso?: string; erreur?: string } {
  const texteDate = valeurs.dateHeure ?? valeurs.date;
  if (texteDate === undefined) return { erreur: 'Date absente' };
  const date = parserDateImport(texteDate, config.formatDate, reference);
  if (!date) return { erreur: `Date illisible : « ${texteDate} » (format attendu : ${formatDateLisible(config.formatDate)})` };
  if (valeurs.dateHeure === undefined && valeurs.heure !== undefined) {
    const heure = parserHeure(valeurs.heure);
    if (!heure) return { erreur: `Heure illisible : « ${valeurs.heure} »` };
    date.setHours(heure.heures, heure.minutes, heure.secondes, 0);
  }
  return { iso: date.toISOString() };
}

function convertirMontantSecondaire(texte: string | undefined, config: ConfigurationImport, erreur: string): { centimes?: number; erreur?: string } {
  if (texte === undefined) return {};
  const r = parserMontant(texte, { separateurDecimal: config.separateurDecimal });
  return r.ok ? { centimes: r.centimes } : { erreur: `${erreur} : « ${texte} »` };
}

/** Convertit les valeurs d'une ligne selon la configuration (profil) de l'import. */
export function convertirValeurs(valeurs: ValeursChamps, config: ConfigurationImport, options: { reference?: Date } = {}): ResultatConversion {
  const convertie: LigneConvertie = {};
  const erreurs: ResultatConversion['erreurs'] = {};

  const date = convertirDate(valeurs, config, options.reference ?? new Date());
  if (date.iso) convertie.dateHeure = date.iso;
  else if (date.erreur) erreurs.dateHeure = date.erreur;

  if (config.operateur) {
    convertie.operateur = config.operateur;
  } else if (valeurs.operateur === undefined) {
    erreurs.operateur = 'Opérateur absent';
  } else {
    const op = reconnaitreOperateur(valeurs.operateur, config.valeursOperateur);
    if (op) convertie.operateur = op;
    else erreurs.operateur = `Opérateur inconnu : « ${valeurs.operateur} »`;
  }

  let typeColonne: TypeOperation | null = null;
  if (valeurs.type !== undefined) {
    typeColonne = reconnaitreType(valeurs.type, config.valeursType);
    if (!typeColonne && !config.typeSelonSigne) erreurs.type = `Type inconnu : « ${valeurs.type} »`;
  }

  if (valeurs.montant === undefined) {
    erreurs.montantCentimes = 'Montant absent';
  } else {
    const r = parserMontant(valeurs.montant, { separateurDecimal: config.separateurDecimal });
    if (!r.ok) {
      erreurs.montantCentimes = r.erreur;
    } else if (config.typeSelonSigne) {
      convertie.montantCentimes = Math.abs(r.centimes);
      convertie.type = r.centimes < 0 ? 'RECEPTION' : (typeColonne ?? 'ENVOI');
    } else {
      convertie.montantCentimes = r.centimes;
    }
  }
  if (!config.typeSelonSigne) {
    if (typeColonne) convertie.type = typeColonne;
    else if (valeurs.type === undefined) erreurs.type = 'Type absent';
  } else if (convertie.type === undefined && typeColonne) {
    convertie.type = typeColonne;
  }

  if (valeurs.devise !== undefined) {
    const devise = normaliserDevise(valeurs.devise);
    if (devise) convertie.devise = devise;
    else erreurs.devise = `Devise inconnue : « ${valeurs.devise} » (code à 3 lettres attendu, ex. EUR)`;
  }

  const frais = convertirMontantSecondaire(valeurs.frais, config, 'Frais invalides');
  if (frais.centimes !== undefined) convertie.fraisCentimes = frais.centimes;
  if (frais.erreur) erreurs.fraisCentimes = frais.erreur;
  const commission = convertirMontantSecondaire(valeurs.commission, config, 'Commission invalide');
  if (commission.centimes !== undefined) convertie.commissionCentimes = commission.centimes;
  if (commission.erreur) erreurs.commissionCentimes = commission.erreur;

  if (valeurs.mtcn !== undefined) convertie.mtcn = valeurs.mtcn;
  if (valeurs.reference !== undefined) convertie.reference = valeurs.reference;
  if (valeurs.client !== undefined) convertie.client = valeurs.client;
  if (valeurs.commentaire !== undefined) convertie.commentaire = valeurs.commentaire;

  return { convertie, erreurs };
}
