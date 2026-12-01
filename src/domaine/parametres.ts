/**
 * Paramètres : valeurs par défaut (D-06) et fusion tolérante d'un enregistrement stocké.
 */
import { schemaParametres, schemaParametresVerrouillage } from './schemas';
import { MODES_FRAIS, OPERATEURS, type ModeFrais, type Parametres } from './types';

export const PARAMETRES_PAR_DEFAUT: Readonly<Parametres> = Object.freeze({
  cle: 'parametres',
  nomPoste: 'Caisse 1',
  deviseParDefaut: 'EUR',
  fraisDansBalance: { WU: 'aucun', RIA: 'aucun', MG: 'aucun' },
  depotsReduisentBalance: true,
  seuilMontantInhabituelCentimes: 300_000,
  seuilSoldeNegatifCentimes: 100_000,
  toleranceEcartCentimes: 100,
  fenetreDoublonMinutes: 10,
  verrouillage: {
    actif: false,
    delaiInactiviteMinutes: 10,
    pin: null,
    tentativesEchouees: 0,
    bloqueJusquA: null,
  },
  rappelSauvegardeJours: 7,
  derniereSauvegardeLe: null,
  modifieLe: '1970-01-01T00:00:00.000Z',
  version: 0,
} satisfies Parametres);

/** Copie profonde modifiable des paramètres par défaut. */
export function parametresParDefaut(): Parametres {
  return structuredClone(PARAMETRES_PAR_DEFAUT);
}

function estObjet(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Complète un enregistrement partiel (ancienne version, restauration…) avec les défauts.
 * Chaque champ invalide est remplacé par sa valeur par défaut : le résultat est toujours valide.
 * Accepte n'importe quelle valeur (objet partiel, JSON restauré…).
 */
export function fusionnerParametres(partiel: unknown): Parametres {
  const resultat = parametresParDefaut();
  if (!estObjet(partiel)) return resultat;
  const forme = schemaParametres.shape;
  const cible = resultat as unknown as Record<string, unknown>;

  for (const cle of Object.keys(forme) as (keyof typeof forme)[]) {
    if (cle === 'cle' || cle === 'fraisDansBalance' || cle === 'verrouillage') continue;
    const valeur = partiel[cle];
    if (valeur === undefined) continue;
    const verif = forme[cle].safeParse(valeur);
    if (verif.success) cible[cle] = verif.data;
  }

  const frais = partiel.fraisDansBalance;
  if (estObjet(frais)) {
    for (const op of OPERATEURS) {
      const mode = frais[op];
      if (typeof mode === 'string' && (MODES_FRAIS as readonly string[]).includes(mode)) {
        resultat.fraisDansBalance[op] = mode as ModeFrais;
      }
    }
  }

  const verrou = partiel.verrouillage;
  if (estObjet(verrou)) {
    const formeVerrou = schemaParametresVerrouillage.shape;
    const cibleVerrou = resultat.verrouillage as unknown as Record<string, unknown>;
    for (const cle of Object.keys(formeVerrou) as (keyof typeof formeVerrou)[]) {
      const valeur = verrou[cle];
      if (valeur === undefined) continue;
      const verif = formeVerrou[cle].safeParse(valeur);
      if (verif.success) cibleVerrou[cle] = verif.data;
    }
  }
  return resultat;
}

/**
 * Devise prise en compte dans les balances. D-05.2 : EUR ; on suit `deviseParDefaut`
 * (EUR par défaut) pour rester cohérent si l'épicerie travaille dans une autre devise.
 */
export function deviseGeree(parametres: Pick<Parametres, 'deviseParDefaut'>): string {
  return parametres.deviseParDefaut;
}
