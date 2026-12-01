/**
 * Étape 5 du pipeline (D-09), seconde partie : valeurs textuelles → champs typés d'une opération.
 *
 * - dates selon `formatDate` (date et heure éventuellement dans deux colonnes) ;
 * - montants via `parserMontant` et le séparateur décimal du profil, ou celui déduit de la colonne
 *   en « automatique » (`separateurDecimal.ts`) : une valeur ambiguë n'est jamais devinée ;
 * - type via `valeursType` (puis mots usuels), ou selon le signe (`typeSelonSigne`) quand la cellule de
 *   type est vide ; une valeur de type non reconnue est toujours une erreur ;
 * - opérateur fixe du profil, sinon colonne + `valeursOperateur` (puis noms usuels).
 *
 * La conversion ne juge pas : un échec est consigné dans `erreurs`, et ce sont les règles de
 * validation (`validation/regles.ts`) qui décident de l'erreur ou de l'avertissement.
 */
import { formaterMontant, parserMontant, type ResultatMontant } from '@/domaine/montants';
import { OPERATEURS, TYPES_OPERATION, type Operateur, type TypeOperation } from '@/domaine/types';
import { formatDateLisible, parserDateImport, parserHeure } from './dates';
import { normaliserCle } from './mapping';
import { estMontantAmbigu, type ChampMontantImport, type SeparateursDecimaux } from './separateurDecimal';
import type { ChampConverti, ConfigurationImport, LigneConvertie, ValeursChamps } from './types';

/** Mots reconnus même s'ils ne figurent pas dans le profil. */
const TYPES_USUELS: Readonly<Record<TypeOperation, readonly string[]>> = {
  ENVOI: ['envoi', 'envoye', 'envoi d argent', 'send', 'sent', 'sending'],
  // « Payé » / « Paid » sont des STATUTS (un envoi peut être « payé ») : jamais un type d'office (revue #6).
  RECEPTION: ['reception', 'recu', 'retrait', 'paiement', 'receive', 'received', 'pay', 'payout', 'pay out'],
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
  /** Conversions réussies mais douteuses (règle `type_signe_incoherent`). */
  avertissements: Partial<Record<ChampConverti, string>>;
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

/** Début du message d'un montant ambigu (« 1,500 ») : la règle propose alors de préciser le séparateur. */
export const MARQUE_MONTANT_AMBIGU = 'ambigu';

const NOMS_MONTANT: Readonly<Record<ChampMontantImport, string>> = { montant: 'Montant ambigu', frais: 'Frais ambigus', commission: 'Commission ambiguë' };

/**
 * Lit un montant de l'import. Séparateur imposé par le profil : lecture directe. En automatique :
 * séparateur déduit de la colonne (`separateursDecimaux`), sinon une valeur ambiguë est refusée
 * plutôt que devinée (revue #4).
 */
export function lireMontant(
  texte: string,
  champ: ChampMontantImport,
  config: Pick<ConfigurationImport, 'separateurDecimal'>,
  separateurs: SeparateursDecimaux,
  devise = 'EUR',
): ResultatMontant {
  if (config.separateurDecimal !== 'auto') return parserMontant(texte, { separateurDecimal: config.separateurDecimal });
  const deduit = separateurs[champ];
  if (deduit) return parserMontant(texte, { separateurDecimal: deduit });
  if (estMontantAmbigu(texte)) {
    const virgule = parserMontant(texte, { separateurDecimal: ',' });
    const point = parserMontant(texte, { separateurDecimal: '.' });
    if (virgule.ok && point.ok && virgule.centimes !== point.centimes) {
      const [petit, grand] = [virgule.centimes, point.centimes].sort((a, b) => Math.abs(a) - Math.abs(b));
      return {
        ok: false,
        erreur: `${NOMS_MONTANT[champ]} : « ${texte} » se lit ${formaterMontant(petit!, devise)} ou ${formaterMontant(grand!, devise)} selon le séparateur décimal.`,
      };
    }
  }
  return parserMontant(texte);
}

function convertirMontantSecondaire(
  texte: string | undefined,
  champ: 'frais' | 'commission',
  lire: (texte: string, champ: ChampMontantImport) => ResultatMontant,
  erreur: string,
): { centimes?: number; erreur?: string } {
  if (texte === undefined) return {};
  const r = lire(texte, champ);
  if (r.ok) return { centimes: r.centimes };
  return { erreur: r.erreur.includes(MARQUE_MONTANT_AMBIGU) ? r.erreur : `${erreur} : « ${texte} »` };
}

export interface OptionsConversion {
  /** Date de référence pour les années sur deux chiffres (défaut : maintenant). */
  reference?: Date;
  /** Séparateur décimal déduit de chaque colonne de montant (profil en « automatique »). */
  separateursDecimaux?: SeparateursDecimaux;
}

/** Convertit les valeurs d'une ligne selon la configuration (profil) de l'import. */
export function convertirValeurs(valeurs: ValeursChamps, config: ConfigurationImport, options: OptionsConversion = {}): ResultatConversion {
  const convertie: LigneConvertie = {};
  const erreurs: ResultatConversion['erreurs'] = {};
  const avertissements: ResultatConversion['avertissements'] = {};
  const deviseLue = valeurs.devise !== undefined ? normaliserDevise(valeurs.devise) : null;
  const separateurs = options.separateursDecimaux ?? {};
  const lire = (texte: string, champ: ChampMontantImport) => lireMontant(texte, champ, config, separateurs, deviseLue ?? 'EUR');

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

  // Une valeur de type présente mais non reconnue est TOUJOURS une erreur, même avec « type selon
  // le signe » : « Refund », « Change »… ne doivent pas devenir silencieusement des envois (revue #5).
  let typeColonne: TypeOperation | null = null;
  if (valeurs.type !== undefined) {
    typeColonne = reconnaitreType(valeurs.type, config.valeursType);
    if (!typeColonne) erreurs.type = `Type inconnu : « ${valeurs.type} »`;
  }

  if (valeurs.montant === undefined) {
    erreurs.montantCentimes = 'Montant absent';
  } else {
    const r = lire(valeurs.montant, 'montant');
    if (!r.ok) {
      erreurs.montantCentimes = r.erreur;
    } else if (config.typeSelonSigne) {
      convertie.montantCentimes = Math.abs(r.centimes);
      if (!erreurs.type) convertie.type = r.centimes < 0 ? 'RECEPTION' : (typeColonne ?? 'ENVOI');
      // Type explicite contredit par le signe : le signe l'emporte, mais jamais en silence.
      if (r.centimes < 0 && typeColonne === 'ENVOI') {
        avertissements.type = `Type « ${valeurs.type ?? ''} » (envoi) mais montant négatif : importé comme réception (« montant négatif = réception »).`;
      }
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
    if (deviseLue) convertie.devise = deviseLue;
    else erreurs.devise = `Devise inconnue : « ${valeurs.devise} » (code à 3 lettres attendu, ex. EUR)`;
  }

  const frais = convertirMontantSecondaire(valeurs.frais, 'frais', lire, 'Frais invalides');
  if (frais.centimes !== undefined) convertie.fraisCentimes = frais.centimes;
  if (frais.erreur) erreurs.fraisCentimes = frais.erreur;
  const commission = convertirMontantSecondaire(valeurs.commission, 'commission', lire, 'Commission invalide');
  if (commission.centimes !== undefined) convertie.commissionCentimes = commission.centimes;
  if (commission.erreur) erreurs.commissionCentimes = commission.erreur;

  if (valeurs.mtcn !== undefined) convertie.mtcn = valeurs.mtcn;
  if (valeurs.reference !== undefined) convertie.reference = valeurs.reference;
  if (valeurs.client !== undefined) convertie.client = valeurs.client;
  if (valeurs.commentaire !== undefined) convertie.commentaire = valeurs.commentaire;

  return { convertie, erreurs, avertissements };
}
