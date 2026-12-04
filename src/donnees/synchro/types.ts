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
  /** `creeLe` du compte serveur au moment de la connexion : détecte un compte recréé. */
  compteCreeLe?: string | null;
  /** Restauration locale faite mais pas encore transmise au serveur : le prochain cycle la propage. */
  restaurationAPropager?: boolean;
  /** Identifiant aléatoire de cette restauration : rend sa transmission au serveur idempotente. */
  restaurationId?: string | null;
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
