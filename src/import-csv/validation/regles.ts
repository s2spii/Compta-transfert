/**
 * Étape 6 du pipeline (D-09) : règles de validation, SÉPARÉES du code d'import.
 *
 * Une règle = `{ code, libelle, niveau, verifier(ligne, contexte) }`, fonction pure qui renvoie
 * zéro, un ou plusieurs problèmes. Chaque problème propose si possible une correction (libellé,
 * et modifications applicables d'un clic dans l'assistant).
 *
 * Ajouter une règle : la déclarer dans `REGLES` (et son code dans `CODES_REGLES`), avec un test
 * dans `regles.test.ts`. Voir `docs/IMPORT_CSV.md`.
 */
import { formaterDateHeure, formaterJour, jourLocal } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LONGUEUR_MAX } from '@/domaine/schemas';
import type { ChampImport } from '@/domaine/types';
import { MARQUE_MONTANT_AMBIGU } from '../conversion';
import { normaliserCle } from '../mapping';
import type { ContexteValidation, LigneATraiter, NiveauProbleme, ProblemeLigne } from '../types';

export const CODES_REGLES = [
  'ligne_vide',
  'ligne_total',
  'transaction_annulee',
  'saut_de_ligne',
  'date_valide',
  'date_future',
  'montant_valide',
  'montant_positif',
  'type_connu',
  'type_signe_incoherent',
  'operateur_connu',
  'devise_connue',
  'devise_geree',
  'frais_valides',
  'frais_superieurs_montant',
  'montant_inhabituel',
  'journee_cloturee',
  'colonnes_incoherentes',
  'reference_alteree',
  'reference_absente',
  'texte_trop_long',
] as const;
export type CodeRegle = (typeof CODES_REGLES)[number];

export interface RegleValidation {
  code: CodeRegle;
  /** Ce que vérifie la règle, en une phrase courte (affiché dans les réglages). */
  libelle: string;
  niveau: NiveauProbleme;
  /** Faux pour les règles indispensables à une opération valide (toujours actives). */
  desactivable: boolean;
  activeParDefaut: boolean;
  /** Risque à afficher quand l'utilisateur désactive la règle (règles de sûreté désactivables). */
  avertissementDesactivation?: string;
  verifier: (ligne: LigneATraiter, contexte: ContexteValidation) => ProblemeLigne | readonly ProblemeLigne[] | null;
}

/** Activation choisie par l'utilisateur (`true`/`false`), par code de règle. */
export type ActivationRegles = Partial<Record<CodeRegle, boolean>>;

type Constat = Omit<ProblemeLigne, 'code' | 'niveau'> & { niveau?: NiveauProbleme };

/** Fabrique une règle : les problèmes héritent du code et du niveau de la règle. */
function regle(
  definition: Omit<RegleValidation, 'verifier' | 'desactivable' | 'activeParDefaut'> & {
    desactivable?: boolean;
    activeParDefaut?: boolean;
    constater: (ligne: LigneATraiter, contexte: ContexteValidation) => Constat | readonly Constat[] | null;
  },
): RegleValidation {
  const { constater, ...reste } = definition;
  return {
    desactivable: true,
    activeParDefaut: true,
    ...reste,
    verifier: (ligne, contexte) => {
      const constats = constater(ligne, contexte);
      if (constats === null) return null;
      const liste: readonly Constat[] = Array.isArray(constats) ? constats : [constats as Constat];
      return liste.map((c) => ({ ...c, code: definition.code, niveau: c.niveau ?? definition.niveau }));
    },
  };
}

const deviseAffichage = (ligne: LigneATraiter, contexte: ContexteValidation) =>
  ligne.convertie.devise && !ligne.erreurs.devise ? ligne.convertie.devise : contexte.parametres.deviseParDefaut;

let devisesIso: ReadonlySet<string> | null | undefined;
function devisesConnues(): ReadonlySet<string> | null {
  if (devisesIso === undefined) {
    const intl = Intl as typeof Intl & { supportedValuesOf?: (cle: 'currency') => string[] };
    devisesIso = typeof intl.supportedValuesOf === 'function' ? new Set(intl.supportedValuesOf('currency')) : null;
  }
  return devisesIso;
}

/** Inverse jour et mois d'un horodatage si le résultat est une date valide et passée. */
function inverserJourMois(iso: string, maintenant: Date): string | null {
  const d = new Date(iso);
  const jour = d.getDate();
  const mois = d.getMonth() + 1;
  if (jour > 12 || jour === mois) return null;
  const inverse = new Date(d.getFullYear(), jour - 1, mois, d.getHours(), d.getMinutes(), d.getSeconds());
  if (inverse.getMonth() !== jour - 1 || inverse.getTime() > maintenant.getTime()) return null;
  return inverse.toISOString();
}

const ALTEREE_PAR_TABLEUR = /^\d+([.,]\d+)?E\+?\d+$/i;

/** Noms des cellules dans les messages (tous les champs sauf le commentaire). */
const NOMS_CELLULES: Readonly<Record<Exclude<ChampImport, 'commentaire'>, string>> = {
  dateHeure: 'date et heure',
  date: 'date',
  heure: 'heure',
  operateur: 'opérateur',
  type: 'type',
  montant: 'montant',
  devise: 'devise',
  frais: 'frais',
  commission: 'commission',
  reference: 'référence',
  mtcn: 'MTCN',
  client: 'client',
  statut: 'statut',
};

/** Début d'une cellule de total : « Total », « TOTAL WU », « Sous-total », « Totaux ». */
const TOTAL = /^(sous[\s-]?)?tot(al|aux)\b/i;

/**
 * Mots d'une transaction qui n'a pas eu lieu ou a été défaite (sans accents, minuscules) : annulée,
 * remboursée, refusée, rejetée, échouée, expirée… « Reversement » (versement) n'en fait pas partie.
 */
const ANNULATION = /\b(annul|cancel|refund|rembours|refus|rejet|reject|void|reversal|reversed|extourn|echec|echou|fail|declin|expir)/;

/** Correction d'un montant ambigu (« 1,500 ») : le séparateur décimal ne se devine pas (revue #4). */
const CORRECTION_SEPARATEUR_DECIMAL = 'Précisez le séparateur décimal du profil (étape « Colonnes » : virgule ou point).';

const LONGUEURS: readonly { champ: 'reference' | 'mtcn' | 'client' | 'commentaire'; libelle: string; max: number }[] = [
  { champ: 'reference', libelle: 'Référence', max: LONGUEUR_MAX.reference },
  { champ: 'mtcn', libelle: 'MTCN', max: LONGUEUR_MAX.reference },
  { champ: 'client', libelle: 'Client', max: LONGUEUR_MAX.client },
  { champ: 'commentaire', libelle: 'Commentaire', max: LONGUEUR_MAX.commentaire },
];

/** Toutes les règles, dans l'ordre d'affichage des problèmes. */
export const REGLES: readonly RegleValidation[] = [
  regle({
    code: 'ligne_vide',
    libelle: 'Ignorer les lignes sans donnée dans les colonnes choisies',
    niveau: 'avertissement',
    constater: (l) =>
      Object.keys(l.valeursLues).length === 0 ? { message: 'Ligne sans donnée dans les colonnes choisies : ignorée', ignorer: true } : null,
  }),
  regle({
    code: 'ligne_total',
    libelle: 'Ignorer les lignes de total ou de sous-total',
    niveau: 'avertissement',
    // Revue #11 : une ligne n'est un total que si sa date est vide (sans aucun chiffre) et qu'une
    // cellule annonce un total, ou si sa PREMIÈRE cellule commence par « Total »/« Sous-total » (hors
    // colonne de texte libre : un client « Total Energies » reste une vraie opération).
    constater: (l) => {
      const celluleDate = l.valeursLues.dateHeure ?? l.valeursLues.date ?? '';
      const dateVide = l.convertie.dateHeure === undefined && !/\d/.test(celluleDate);
      const premiere = (l.cellules[0] ?? '').trim();
      const texteLibre = [l.valeursLues.client, l.valeursLues.commentaire, l.valeursLues.reference, l.valeursLues.mtcn].includes(premiere);
      const total = (TOTAL.test(premiere) && !texteLibre) || (dateVide && l.cellules.some((c) => TOTAL.test(c.trim())));
      return total ? { message: 'Ligne de total ignorée', ignorer: true } : null;
    },
  }),
  regle({
    code: 'transaction_annulee',
    libelle: 'Ignorer les transactions annulées, remboursées ou refusées (colonne statut ou type)',
    niveau: 'avertissement',
    constater: (l) => {
      for (const champ of ['statut', 'type'] as const) {
        const valeur = l.valeursLues[champ];
        if (valeur !== undefined && ANNULATION.test(normaliserCle(valeur))) {
          return {
            message: `Transaction annulée, remboursée ou refusée (« ${valeur} ») : ignorée, elle ne compte pas.`,
            ignorer: true,
            correction: { libelle: 'Si elle a bien eu lieu, cochez « Importer quand même ».' },
          };
        }
      }
      return null;
    },
  }),
  regle({
    code: 'saut_de_ligne',
    libelle: 'Aucun saut de ligne dans les cellules utiles (date, montant, type, opérateur, client…)',
    niveau: 'erreur',
    desactivable: false,
    // Revue #2 : un saut de ligne dans une cellule utile trahit un guillemet mal placé qui a avalé
    // des lignes du fichier. Seul le commentaire peut légitimement tenir sur plusieurs lignes.
    constater: (l) => {
      const constats: Constat[] = [];
      for (const [champ, valeur] of Object.entries(l.valeursLues) as [keyof typeof NOMS_CELLULES | 'commentaire', string][]) {
        if (champ === 'commentaire' || !/[\r\n]/.test(valeur)) continue;
        constats.push({
          message: `Saut de ligne dans la cellule « ${NOMS_CELLULES[champ]} » : un guillemet est sans doute mal placé et des lignes du fichier ont pu être avalées.`,
          correction: { libelle: 'Corrigez les guillemets du fichier, puis déposez-le à nouveau.' },
        });
      }
      return constats.length > 0 ? constats : null;
    },
  }),
  regle({
    code: 'date_valide',
    libelle: 'Date lisible',
    niveau: 'erreur',
    desactivable: false,
    constater: (l) =>
      l.erreurs.dateHeure
        ? {
            message: l.erreurs.dateHeure,
            champ: 'dateHeure',
            correction: { libelle: 'Vérifiez la colonne et le format de date choisis (étape « Colonnes »).' },
          }
        : null,
  }),
  regle({
    code: 'date_future',
    libelle: 'Date non future',
    niveau: 'erreur',
    constater: (l, ctx) => {
      const iso = l.convertie.dateHeure;
      if (!iso || new Date(iso).getTime() <= ctx.maintenant.getTime()) return null;
      const inverse = inverserJourMois(iso, ctx.maintenant);
      return {
        message: `Date dans le futur : ${formaterDateHeure(iso)}`,
        champ: 'dateHeure',
        correction: inverse
          ? { libelle: `Jour et mois inversés ? Lire le ${formaterDateHeure(inverse)}`, modifications: { dateHeure: inverse } }
          : { libelle: 'Vérifiez le format de date (jour et mois inversés ?).' },
      };
    },
  }),
  regle({
    code: 'montant_valide',
    libelle: 'Montant lisible',
    niveau: 'erreur',
    desactivable: false,
    constater: (l) =>
      l.erreurs.montantCentimes
        ? {
            message: l.erreurs.montantCentimes,
            champ: 'montantCentimes',
            correction: {
              libelle: l.erreurs.montantCentimes.includes(MARQUE_MONTANT_AMBIGU)
                ? CORRECTION_SEPARATEUR_DECIMAL
                : 'Vérifiez la colonne du montant et le séparateur décimal (étape « Colonnes »).',
            },
          }
        : null,
  }),
  regle({
    code: 'montant_positif',
    libelle: 'Montant strictement positif',
    niveau: 'erreur',
    desactivable: false,
    constater: (l, ctx) => {
      const m = l.convertie.montantCentimes;
      if (m === undefined || m > 0) return null;
      if (m === 0) return { message: 'Montant nul', champ: 'montantCentimes' };
      const devise = deviseAffichage(l, ctx);
      const absolu = Math.abs(m);
      return {
        message: `Montant négatif : ${formaterMontant(m, devise)}`,
        champ: 'montantCentimes',
        correction:
          l.convertie.type === 'RECEPTION'
            ? { libelle: `Retenir ${formaterMontant(absolu, devise)} (réception) ?`, modifications: { montantCentimes: absolu } }
            : {
                libelle: `Interpréter comme une réception de ${formaterMontant(absolu, devise)} ?`,
                modifications: { type: 'RECEPTION', montantCentimes: absolu },
              },
      };
    },
  }),
  regle({
    code: 'type_connu',
    libelle: 'Type d’opération reconnu (envoi ou réception)',
    niveau: 'erreur',
    desactivable: false,
    constater: (l) =>
      l.erreurs.type
        ? {
            message: l.erreurs.type,
            champ: 'type',
            correction: {
              libelle: l.valeurs.type
                ? `Ajoutez « ${l.valeurs.type} » aux valeurs d’envoi ou de réception (étape « Colonnes »).`
                : 'Choisissez la colonne du type, une valeur par défaut, ou « montant négatif = réception » (étape « Colonnes »).',
            },
          }
        : null,
  }),
  regle({
    code: 'type_signe_incoherent',
    libelle: 'Type de la colonne cohérent avec le signe du montant (« montant négatif = réception »)',
    niveau: 'avertissement',
    constater: (l) =>
      l.avertissements?.type
        ? {
            message: l.avertissements.type,
            champ: 'type',
            correction: { libelle: 'Garder le type de la colonne (envoi) ?', modifications: { type: 'ENVOI' } },
          }
        : null,
  }),
  regle({
    code: 'operateur_connu',
    libelle: 'Opérateur reconnu (Western Union, RIA ou MoneyGram)',
    niveau: 'erreur',
    desactivable: false,
    constater: (l) =>
      l.erreurs.operateur
        ? {
            message: l.erreurs.operateur,
            champ: 'operateur',
            correction: {
              libelle: l.valeurs.operateur
                ? `Associez « ${l.valeurs.operateur} » à un opérateur, ou choisissez un opérateur unique pour le fichier (étape « Colonnes »).`
                : 'Choisissez l’opérateur du fichier (étape « Colonnes »).',
            },
          }
        : null,
  }),
  regle({
    code: 'devise_connue',
    libelle: 'Devise connue (code ISO à 3 lettres)',
    niveau: 'erreur',
    desactivable: false,
    constater: (l) => {
      if (l.erreurs.devise) return { message: l.erreurs.devise, champ: 'devise' };
      const devise = l.convertie.devise;
      const connues = devisesConnues();
      return devise && connues && !connues.has(devise) ? { message: `Devise inconnue : ${devise}`, champ: 'devise' } : null;
    },
  }),
  regle({
    code: 'devise_geree',
    libelle: 'Signaler les devises qui ne comptent pas dans les balances',
    niveau: 'avertissement',
    constater: (l, ctx) => {
      const devise = l.convertie.devise;
      const geree = ctx.parametres.deviseParDefaut;
      return devise && !l.erreurs.devise && devise !== geree
        ? { message: `Devise ${devise} : l’opération ne comptera pas dans les balances (seul ${geree} est suivi).`, champ: 'devise' }
        : null;
    },
  }),
  regle({
    code: 'frais_valides',
    libelle: 'Frais et commission lisibles et positifs',
    niveau: 'erreur',
    desactivable: false,
    constater: (l) => {
      const constats: Constat[] = [];
      for (const champ of ['fraisCentimes', 'commissionCentimes'] as const) {
        const nom = champ === 'fraisCentimes' ? 'Frais' : 'Commission';
        const erreur = l.erreurs[champ];
        const valeur = l.convertie[champ];
        if (erreur) {
          constats.push({ message: erreur, champ, ...(erreur.includes(MARQUE_MONTANT_AMBIGU) ? { correction: { libelle: CORRECTION_SEPARATEUR_DECIMAL } } : {}) });
        }
        else if (valeur !== undefined && valeur < 0) {
          constats.push({
            message: `${nom} négati${champ === 'fraisCentimes' ? 'fs' : 've'} : ${formaterMontant(valeur)}`,
            champ,
            correction: { libelle: `Retenir ${formaterMontant(-valeur)} ?`, modifications: { [champ]: -valeur } },
          });
        }
      }
      return constats.length > 0 ? constats : null;
    },
  }),
  regle({
    code: 'frais_superieurs_montant',
    libelle: 'Signaler des frais supérieurs au montant',
    niveau: 'avertissement',
    constater: (l, ctx) => {
      const { fraisCentimes: frais, montantCentimes: montant } = l.convertie;
      return frais !== undefined && montant !== undefined && montant > 0 && frais > montant
        ? {
            message: `Frais (${formaterMontant(frais, deviseAffichage(l, ctx))}) supérieurs au montant : colonnes inversées ?`,
            champ: 'fraisCentimes',
          }
        : null;
    },
  }),
  regle({
    code: 'montant_inhabituel',
    libelle: 'Signaler les montants au-delà du seuil des paramètres',
    niveau: 'avertissement',
    constater: (l, ctx) => {
      const m = l.convertie.montantCentimes;
      const seuil = ctx.parametres.seuilMontantInhabituelCentimes;
      const devise = deviseAffichage(l, ctx);
      return m !== undefined && seuil > 0 && m > seuil
        ? { message: `Montant inhabituel : ${formaterMontant(m, devise)} (seuil : ${formaterMontant(seuil, devise)})`, champ: 'montantCentimes' }
        : null;
    },
  }),
  regle({
    code: 'journee_cloturee',
    libelle: 'Journée non clôturée',
    niveau: 'erreur',
    desactivable: false,
    constater: (l, ctx) => {
      const iso = l.convertie.dateHeure;
      if (!iso) return null;
      const jour = jourLocal(iso);
      return ctx.joursClotures.has(jour)
        ? {
            message: `La journée du ${formaterJour(jour)} est clôturée.`,
            champ: 'dateHeure',
            correction: { libelle: `Rouvrez la journée du ${formaterJour(jour)} (écran Journée), puis relancez la vérification.` },
          }
        : null;
    },
  }),
  regle({
    code: 'colonnes_incoherentes',
    libelle: 'Refuser les lignes dont le nombre de cellules diffère de l’en-tête',
    // Revue #3 : une cellule en trop ou en moins DÉCALE les valeurs (« 150,50 » coupé par un
    // séparateur virgule devient 150 € de montant et 50 € de frais) : erreur, pas avertissement.
    niveau: 'erreur',
    avertissementDesactivation:
      'Règle désactivée : les lignes au nombre de cellules incohérent seront importées, avec des valeurs peut-être décalées (montant, frais, référence…). Vérifiez chacune.',
    constater: (l) => {
      const attendu = l.nombreColonnesAttendu;
      const n = l.cellules.length;
      if (attendu <= 0 || n === attendu) return null;
      // Cellules vides en trop à la fin (séparateur final) : rien n'est décalé.
      if (n > attendu && l.cellules.slice(attendu).every((c) => c.trim() === '')) return null;
      return { message: `La ligne compte ${n} cellules au lieu de ${attendu} : les valeurs risquent d’être décalées. Vérifiez le séparateur ou les guillemets.` };
    },
  }),
  regle({
    code: 'reference_alteree',
    libelle: 'Signaler les références abîmées par un tableur (notation scientifique)',
    niveau: 'avertissement',
    constater: (l) => {
      const constats: Constat[] = [];
      for (const champ of ['mtcn', 'reference'] as const) {
        const valeur = l.convertie[champ];
        if (valeur && ALTEREE_PAR_TABLEUR.test(valeur.trim())) {
          constats.push({
            message: `${champ === 'mtcn' ? 'MTCN' : 'Référence'} abîmé${champ === 'mtcn' ? '' : 'e'} par un tableur : « ${valeur} ». Réexportez le fichier sans l’ouvrir dans Excel.`,
            champ,
          });
        }
      }
      return constats.length > 0 ? constats : null;
    },
  }),
  regle({
    code: 'reference_absente',
    libelle: 'Signaler les lignes sans MTCN ni référence',
    niveau: 'avertissement',
    activeParDefaut: false,
    constater: (l) =>
      !l.convertie.mtcn && !l.convertie.reference
        ? { message: 'Ni MTCN ni référence : les doublons ne pourront être repérés que par montant et heure.' }
        : null,
  }),
  regle({
    code: 'texte_trop_long',
    libelle: 'Textes de longueur acceptable',
    niveau: 'erreur',
    desactivable: false,
    constater: (l) => {
      const constats: Constat[] = [];
      for (const { champ, libelle, max } of LONGUEURS) {
        const valeur = l.convertie[champ];
        if (valeur !== undefined && valeur.length > max) {
          constats.push({
            message: `${libelle} trop long (${valeur.length} caractères, ${max} au maximum)`,
            champ,
            correction: { libelle: `Tronquer à ${max} caractères ?`, modifications: { [champ]: valeur.slice(0, max) } },
          });
        }
      }
      return constats.length > 0 ? constats : null;
    },
  }),
];

/** Règles actives : défaut de chaque règle, modifié par l'activation (sauf règles indispensables). */
export function reglesActives(activation: ActivationRegles = {}): RegleValidation[] {
  return REGLES.filter((r) => (r.desactivable ? (activation[r.code] ?? r.activeParDefaut) : true));
}

/** Applique les règles à une ligne et renvoie tous les problèmes trouvés. */
export function validerLigne(ligne: LigneATraiter, contexte: ContexteValidation, regles: readonly RegleValidation[] = reglesActives()): ProblemeLigne[] {
  const problemes: ProblemeLigne[] = [];
  for (const r of regles) {
    const resultat = r.verifier(ligne, contexte);
    if (resultat === null) continue;
    if (Array.isArray(resultat)) problemes.push(...(resultat as readonly ProblemeLigne[]));
    else problemes.push(resultat as ProblemeLigne);
  }
  return problemes;
}
