/**
 * Historique de traçabilité des balances : chaque mouvement comptabilisé (journal du domaine)
 * plus, si l'utilisateur le demande, les opérations / dépôts NON comptés (brouillons, annulés,
 * autre devise…) marqués comme tels. Logique pure, testée sans React.
 */
import {
  estDepotCompte,
  estOperationComptee,
  type Mouvement,
  type NatureMouvement,
  type ParametresCalcul,
} from '@/domaine/calculs/balances';
import type { Jour } from '@/domaine/dates';
import { LIBELLES_OPERATEUR, LIBELLES_TYPE } from '@/domaine/operateurs';
import { normaliserReference } from '@/domaine/doublons';
import { normaliserTexteRecherche } from '@/domaine/texte';
import type { Depot, Operateur, Operation } from '@/domaine/types';

export type StatutLigne = 'validee' | 'brouillon' | 'annulee';

export interface LigneHistorique {
  cle: string;
  horodatage: string;
  jour: Jour;
  source: 'operation' | 'depot';
  sourceId: string;
  operateur: Operateur;
  nature: NatureMouvement;
  reference: string | undefined;
  /** Référence et MTCN bruts ; leur forme normalisée n'est calculée qu'au premier filtrage par texte. */
  sourcesRecherche: readonly (string | undefined)[];
  statut: StatutLigne;
  montantCentimes: number;
  /** `null` si la ligne n'est pas comptée. */
  variationCentimes: number | null;
  balanceApresCentimes: number | null;
  balanceGlobaleApresCentimes: number | null;
  comptee: boolean;
  motifNonComptee?: string;
}

export const LIBELLES_NATURE_HISTORIQUE: Record<NatureMouvement, string> = {
  ENVOI: LIBELLES_TYPE.ENVOI,
  RECEPTION: LIBELLES_TYPE.RECEPTION,
  DEPOT: 'Dépôt en banque',
};

function texteRecherche(valeurs: readonly (string | undefined)[]): string {
  return valeurs
    .filter((v): v is string => v !== undefined && v !== '')
    .map((v) => `${normaliserTexteRecherche(v)} ${normaliserReference(v)}`)
    .join(' ');
}

/**
 * Texte normalisé (référence, MTCN) d'une ligne, mémorisé : la normalisation Unicode de tout
 * l'historique (des dizaines de milliers de lignes) n'est faite que si l'on filtre par texte.
 */
const textesRecherche = new WeakMap<LigneHistorique, string>();
export function rechercheLigne(ligne: LigneHistorique): string {
  let texte = textesRecherche.get(ligne);
  if (texte === undefined) {
    texte = texteRecherche(ligne.sourcesRecherche);
    textesRecherche.set(ligne, texte);
  }
  return texte;
}

/** Lignes (comptées et non comptées) dans l'ordre chronologique. */
export function construireLignesHistorique(
  journal: readonly Mouvement[],
  operations: readonly Operation[],
  depots: readonly Depot[],
  parametres: ParametresCalcul,
): LigneHistorique[] {
  const operationsParId = new Map(operations.map((o) => [o.id, o]));
  const lignes: LigneHistorique[] = journal.map((m) => {
    const op = m.source === 'operation' ? operationsParId.get(m.sourceId) : undefined;
    return {
      cle: `${m.source}:${m.sourceId}:${m.operateur}`,
      horodatage: m.horodatage,
      jour: m.jour,
      source: m.source,
      sourceId: m.sourceId,
      operateur: m.operateur,
      nature: m.nature,
      reference: m.reference,
      sourcesRecherche: [m.reference, op?.mtcn],
      statut: 'validee',
      montantCentimes: m.montantCentimes,
      variationCentimes: m.variationCentimes,
      balanceApresCentimes: m.balanceApresCentimes,
      balanceGlobaleApresCentimes: m.balanceGlobaleApresCentimes,
      comptee: true,
    };
  });

  for (const o of operations) {
    if (o.supprimeLe !== null || estOperationComptee(o, parametres)) continue;
    const motif = o.statut === 'brouillon' ? 'Brouillon' : o.statut === 'annulee' ? 'Annulée' : `Devise non gérée (${o.devise})`;
    lignes.push({
      cle: `operation:${o.id}:${o.operateur}`,
      horodatage: o.dateHeure,
      jour: o.jour,
      source: 'operation',
      sourceId: o.id,
      operateur: o.operateur,
      nature: o.type,
      reference: o.reference,
      sourcesRecherche: [o.reference, o.mtcn],
      statut: o.statut,
      montantCentimes: o.montantCentimes,
      variationCentimes: null,
      balanceApresCentimes: null,
      balanceGlobaleApresCentimes: null,
      comptee: false,
      motifNonComptee: motif,
    });
  }
  for (const d of depots) {
    if (d.supprimeLe !== null) continue;
    const compte = estDepotCompte(d, parametres);
    if (compte && parametres.depotsReduisentBalance) continue;
    const motif = !compte ? (d.statut === 'annule' ? 'Annulé' : `Devise non gérée (${d.devise})`) : 'Sans effet sur la balance (réglage)';
    for (const l of d.repartition) {
      lignes.push({
        cle: `depot:${d.id}:${l.operateur}`,
        horodatage: d.dateHeure,
        jour: d.jour,
        source: 'depot',
        sourceId: d.id,
        operateur: l.operateur,
        nature: 'DEPOT',
        reference: d.reference,
        sourcesRecherche: [d.reference],
        statut: d.statut === 'annule' ? 'annulee' : 'validee',
        montantCentimes: l.montantCentimes,
        variationCentimes: null,
        balanceApresCentimes: null,
        balanceGlobaleApresCentimes: null,
        comptee: false,
        motifNonComptee: motif,
      });
    }
  }
  // Tri stable : l'ordre relatif du journal est conservé à horodatage égal.
  return lignes
    .map((l, i) => ({ l, i }))
    .sort((a, b) => (a.l.horodatage < b.l.horodatage ? -1 : a.l.horodatage > b.l.horodatage ? 1 : a.i - b.i))
    .map(({ l }) => l);
}

export type FiltreStatut = '' | 'brouillon' | 'annulee' | 'tous';

export interface FiltresHistorique {
  /** Jour (`YYYY-MM-DD`) ou `''` si non borné. */
  debut: string;
  fin: string;
  operateur: Operateur | '';
  nature: NatureMouvement | '';
  montantMinCentimes: number | null;
  montantMaxCentimes: number | null;
  reference: string;
  /** `''` : mouvements comptés dans la balance (défaut). */
  statut: FiltreStatut;
}

export const FILTRES_HISTORIQUE_VIDES: FiltresHistorique = {
  debut: '',
  fin: '',
  operateur: '',
  nature: '',
  montantMinCentimes: null,
  montantMaxCentimes: null,
  reference: '',
  statut: '',
};

export function compterFiltresActifs(f: FiltresHistorique): number {
  return [
    f.debut !== '' || f.fin !== '',
    f.operateur !== '',
    f.nature !== '',
    f.montantMinCentimes !== null || f.montantMaxCentimes !== null,
    f.reference.trim() !== '',
    f.statut !== '',
  ].filter(Boolean).length;
}

export function filtrerHistorique(lignes: readonly LigneHistorique[], f: FiltresHistorique): LigneHistorique[] {
  const texte = normaliserTexteRecherche(f.reference.trim());
  const refNormalisee = normaliserReference(f.reference);
  return lignes.filter((l) => {
    if (f.statut === '' && !l.comptee) return false;
    if (f.statut === 'brouillon' && l.statut !== 'brouillon') return false;
    if (f.statut === 'annulee' && l.statut !== 'annulee') return false;
    if (f.debut !== '' && l.jour < f.debut) return false;
    if (f.fin !== '' && l.jour > f.fin) return false;
    if (f.operateur !== '' && l.operateur !== f.operateur) return false;
    if (f.nature !== '' && l.nature !== f.nature) return false;
    if (f.montantMinCentimes !== null && l.montantCentimes < f.montantMinCentimes) return false;
    if (f.montantMaxCentimes !== null && l.montantCentimes > f.montantMaxCentimes) return false;
    if (texte !== '') {
      const recherche = rechercheLigne(l);
      if (!recherche.includes(texte) && !(refNormalisee !== '' && recherche.includes(refNormalisee))) return false;
    }
    return true;
  });
}

export function descriptionSource(l: LigneHistorique): string {
  return `${LIBELLES_NATURE_HISTORIQUE[l.nature]} ${LIBELLES_OPERATEUR[l.operateur]}${l.reference ? ` · ${l.reference}` : ''}`;
}
