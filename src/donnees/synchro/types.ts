/** Types de l'état local de synchronisation (tables `synchro` et `revisionsSynchro`). */

export interface EtatSynchroLocal {
  cle: 'etat';
  actif: boolean;
  generation: number;
  curseur: number;
  appareilId: string | null;
  derniereSynchroLe: string | null;
  /** `'premier'` : premier raccordement à choisir ; `'generation'` : restauration faite ailleurs. */
  raccordement: 'fait' | 'premier' | 'generation';
  derniereErreur: string | null;
  ignores: number;
}

export interface CleDonneesLocale {
  cle: 'cle-donnees';
  octets: Uint8Array<ArrayBuffer>;
}

export interface RevisionSynchro {
  /** `${table}/${id}` */
  cle: string;
  rev: number;
  empreinte?: string;
}
