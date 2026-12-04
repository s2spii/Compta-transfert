/** État local de la synchronisation : état, clé de données, révisions. */
import type { TableSynchro } from '@/domaine/synchro';
import { importerCleDonnees } from '@/securite/clesSynchro';
import { db } from '../db';
import type { CleDonneesLocale, EtatSynchroLocal } from './types';
import { sousVerrouSynchro } from './verrou';

const ETAT_PAR_DEFAUT: EtatSynchroLocal = {
  cle: 'etat',
  actif: false,
  generation: 0,
  curseur: 0,
  appareilId: null,
  derniereSynchroLe: null,
  raccordement: 'fait',
  derniereErreur: null,
  ignores: 0,
};

let cacheCle: CryptoKey | null = null;

export function cleRevision(table: TableSynchro, id: string): string {
  return `${table}/${id}`;
}

export async function lireEtatSynchro(): Promise<EtatSynchroLocal> {
  const e = await db.synchro.get('etat');
  return { ...ETAT_PAR_DEFAUT, ...(e as Partial<EtatSynchroLocal> | undefined), cle: 'etat' };
}

export async function modifierEtatSynchro(modifs: Partial<Omit<EtatSynchroLocal, 'cle'>>): Promise<EtatSynchroLocal> {
  return db.transaction('rw', db.synchro, async () => {
    const suivant: EtatSynchroLocal = { ...(await lireEtatSynchro()), ...modifs, cle: 'etat' };
    await db.synchro.put(suivant);
    return suivant;
  });
}

export async function enregistrerCleDonnees(brute: Uint8Array<ArrayBuffer>): Promise<void> {
  const cle: CleDonneesLocale = { cle: 'cle-donnees', octets: brute };
  await db.synchro.put(cle);
  cacheCle = null;
}

export async function lireCleDonneesBrute(): Promise<Uint8Array<ArrayBuffer> | null> {
  const c = (await db.synchro.get('cle-donnees')) as CleDonneesLocale | undefined;
  return c?.octets ?? null;
}

export async function lireCleDonnees(): Promise<CryptoKey | null> {
  if (cacheCle) return cacheCle;
  const brute = await lireCleDonneesBrute();
  if (!brute) return null;
  cacheCle = await importerCleDonnees(brute);
  return cacheCle;
}

/** Oublie la clé importée gardée en mémoire (changement d'appareil simulé dans les tests). */
export function viderCacheCle(): void {
  cacheCle = null;
}

/** Oublie état, clé et révisions, sous le verrou de synchronisation (jamais au milieu d'un cycle). */
export async function oublierSynchroLocale(): Promise<void> {
  await sousVerrouSynchro(() =>
    db.transaction('rw', db.synchro, db.revisionsSynchro, async () => {
      await db.synchro.clear();
      await db.revisionsSynchro.clear();
    }),
  );
  cacheCle = null;
}
