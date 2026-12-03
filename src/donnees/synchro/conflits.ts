/**
 * Intégration d'un enregistrement distant : reçu par le pull, ou version serveur renvoyée par un
 * conflit de push (spec §6.4 et §6.6).
 *
 * - `preparerDistant`, HORS transaction : déchiffrement, validation, contenu des justificatifs.
 * - `integrerDistant`, DANS la transaction du moteur : application directe quand l'appareil n'a
 *   rien en attente pour cet enregistrement, sinon résolution du conflit contre l'état local relu
 *   dans cette même transaction (une saisie concurrente ne peut donc pas s'intercaler).
 *
 * Aucun appel réseau ni cryptographique n'a lieu dans une transaction : IndexedDB la validerait
 * pendant l'attente.
 */
import { z } from 'zod';
import { formaterJour } from '@/domaine/dates';
import {
  CHAMPS_PARAMETRES_SYNCHRONISES,
  choisirGagnant,
  fusionnerJournees,
  horodatageEnregistrement,
  versionRetenueJournee,
} from '@/domaine/fusionSynchro';
import { fusionnerParametres, PARAMETRES_PAR_DEFAUT } from '@/domaine/parametres';
import { schemaDateHeure } from '@/domaine/schemas';
import type { EnregistrementServeur, TableSynchro } from '@/domaine/synchro';
import type { EntiteAudit, Journee, OutboxSynchro } from '@/domaine/types';
import { ErreurDechiffrement } from '@/securite/chiffrement';
import { dechiffrerEnregistrement } from '@/securite/paquetSynchro';
import { ecrireAudit } from '../commun';
import { db } from '../db';
import { ErreurApi, type ClientApi } from './client';
import { cleRevision } from './etat';
import { telechargerContenuPiece } from './pieces';
import { appliquerDistant, ENTITE_DE_TABLE, ErreurDonneeDistante, lireLocal, validerDistant } from './serialisation';
import type { RevisionSynchro } from './types';

interface Adresse {
  table: TableSynchro;
  id: string;
  rev: number;
}

/** Enregistrement distant déchiffré et validé : pierre tombale ou valeur (avec le contenu d'un justificatif). */
export type Distant =
  | (Adresse & { supprime: true; modifieLe: string })
  | (Adresse & { supprime: false; valeur: Record<string, unknown>; contenuPiece?: Blob | undefined });

/** `applique` : rien en attente localement ; `identique` : les deux versions sont égales ; sinon un conflit résolu. */
export type Issue = 'applique' | 'identique' | 'distant' | 'local' | 'fusion';

export const estConflit = (issue: Issue): boolean => issue === 'distant' || issue === 'local' || issue === 'fusion';

/** Contenu d'une pierre tombale : la date de la suppression. */
const schemaPierreTombale = z.object({ modifieLe: schemaDateHeure });

// ─── Préparation (hors transaction) ─────────────────────────────────────────

async function contenuPiece(client: ClientApi, cle: CryptoKey, id: string, valeur: Record<string, unknown>): Promise<Blob> {
  const taille = Number(valeur.tailleOctets);
  // Un justificatif n'est jamais modifié (identifiant aléatoire, contenu fixe) : déjà présent, il n'est pas retéléchargé.
  const locale = await db.piecesJointes.get(id);
  if (locale && locale.tailleOctets === taille && locale.contenu.size === taille) return locale.contenu;
  let contenu: Blob;
  try {
    contenu = await telechargerContenuPiece(client, cle, id, Number(valeur.morceaux), String(valeur.typeMime));
  } catch (erreur) {
    if (erreur instanceof ErreurDechiffrement || (erreur instanceof ErreurApi && erreur.code === 'introuvable')) {
      throw new ErreurDonneeDistante('Justificatif reçu illisible ou incomplet.');
    }
    throw erreur; // réseau, session, génération : le cycle s'arrête avant ce justificatif
  }
  if (contenu.size !== taille) throw new ErreurDonneeDistante('Justificatif reçu incomplet.');
  return contenu;
}

/**
 * Déchiffre et valide un enregistrement du serveur (et télécharge le contenu d'un justificatif).
 * Donnée illisible ou invalide → `ErreurDonneeDistante` ; les erreurs réseau ou d'API sont relayées.
 */
export async function preparerDistant(e: EnregistrementServeur, cle: CryptoKey, client: ClientApi): Promise<Distant> {
  let brut: unknown;
  try {
    brut = await dechiffrerEnregistrement(cle, e.table, e.id, e.contenu);
  } catch (erreur) {
    if (erreur instanceof ErreurDechiffrement) throw new ErreurDonneeDistante(`Enregistrement reçu illisible (${e.table}).`);
    throw erreur;
  }
  const adresse: Adresse = { table: e.table, id: e.id, rev: e.rev };
  if (e.supprime) {
    const tombe = schemaPierreTombale.safeParse(brut);
    // Le journal d'audit et les paramètres ne sont jamais supprimés.
    if (!tombe.success || e.table === 'audit' || e.table === 'parametres') throw new ErreurDonneeDistante(`Suppression reçue invalide (${e.table}).`);
    return { ...adresse, supprime: true, modifieLe: tombe.data.modifieLe };
  }
  const valeur = validerDistant(e.table, e.id, brut);
  if (e.table !== 'piecesJointes') return { ...adresse, supprime: false, valeur };
  return { ...adresse, supprime: false, valeur, contenuPiece: await contenuPiece(client, cle, e.id, valeur) };
}

// ─── Empreintes ─────────────────────────────────────────────────────────────

/** JSON à clés triées (sans les `undefined`) : deux valeurs égales ont la même chaîne. */
export function jsonStable(valeur: unknown): string {
  if (Array.isArray(valeur)) return `[${valeur.map((v) => jsonStable(v)).join(',')}]`;
  if (valeur !== null && typeof valeur === 'object') {
    const objet = valeur as Record<string, unknown>;
    const cles = Object.keys(objet)
      .filter((k) => objet[k] !== undefined)
      .sort();
    return `{${cles.map((k) => `${JSON.stringify(k)}:${jsonStable(objet[k])}`).join(',')}}`;
  }
  return JSON.stringify(valeur) ?? 'null';
}

/** Empreinte des seuls champs synchronisés des paramètres (sans `modifieLe`, que modifient aussi les champs locaux). */
export function empreinteParametres(p: Record<string, unknown>): string {
  return jsonStable(CHAMPS_PARAMETRES_SYNCHRONISES.map((champ) => p[champ]));
}

const EMPREINTE_PARAMETRES_PAR_DEFAUT = empreinteParametres({ ...PARAMETRES_PAR_DEFAUT });

/**
 * Les champs synchronisés des paramètres ont-ils changé sur cet appareil depuis la dernière synchro ?
 * Avant toute synchro, la référence est l'ensemble des valeurs par défaut : un appareil qui n'a changé
 * que son nom de poste ou son PIN n'écrase pas les règles de calcul des autres.
 */
export function parametresModifies(local: Record<string, unknown> | undefined, revision: RevisionSynchro | undefined): boolean {
  return local !== undefined && empreinteParametres(local) !== (revision?.empreinte ?? EMPREINTE_PARAMETRES_PAR_DEFAUT);
}

// ─── Outbox et révisions (dans une transaction) ─────────────────────────────

function entreesOutbox(table: TableSynchro, id: string): Promise<OutboxSynchro[]> {
  return db.outbox.where('[entite+entiteId]').equals([ENTITE_DE_TABLE[table], id]).toArray();
}

/** Supprime les entrées d'outbox d'un enregistrement (seulement celles d'identifiant ≤ `idMax` s'il est donné). */
export async function supprimerEntrees(table: TableSynchro, id: string, idMax?: number): Promise<void> {
  const ids = (await entreesOutbox(table, id)).map((e) => e.id).filter((n): n is number => n !== undefined && (idMax === undefined || n <= idMax));
  await db.outbox.bulkDelete(ids);
}

/**
 * Règle unique d'une modification locale en attente : des entrées d'outbox pour l'enregistrement ;
 * pour les paramètres, il faut en plus que les champs synchronisés aient changé. Jamais pour l'audit.
 */
function estEnAttente(table: TableSynchro, entrees: readonly OutboxSynchro[], local: Record<string, unknown> | undefined, revision: RevisionSynchro | undefined): boolean {
  if (table === 'audit' || entrees.length === 0) return false;
  return table !== 'parametres' || parametresModifies(local, revision);
}

/** Une modification locale de cet enregistrement attend-elle d'être envoyée ? (dans une transaction) */
export async function modificationEnAttente(table: TableSynchro, id: string): Promise<boolean> {
  const [revision, entrees, local] = await Promise.all([db.revisionsSynchro.get(cleRevision(table, id)), entreesOutbox(table, id), lireLocal(table, id)]);
  return estEnAttente(table, entrees, local, revision);
}

export async function noterRevision(cle: string, rev: number, empreinte: string | undefined): Promise<void> {
  const revision: RevisionSynchro = { cle, rev };
  if (empreinte !== undefined) revision.empreinte = empreinte;
  await db.revisionsSynchro.put(revision);
}

// ─── Résolution (dans une transaction) ──────────────────────────────────────

/** Entité d'audit d'un conflit (ruling R4) : celle de la table quand elle existe. */
const ENTITE_AUDIT_DE_TABLE: Partial<Record<TableSynchro, EntiteAudit>> = {
  operations: 'operation',
  depots: 'depot',
  journees: 'journee',
  importLots: 'import',
  profilsImport: 'profil_import',
  parametres: 'parametres',
};

const LIBELLE_TABLE: Record<TableSynchro, string> = {
  operations: 'opération',
  depots: 'dépôt',
  piecesJointes: 'justificatif',
  journees: 'journée',
  importLots: 'import',
  profilsImport: 'profil d’import',
  audit: 'journal',
  parametres: 'paramètres',
};

const datee = (v: Record<string, unknown>) => ({
  modifieLe: horodatageEnregistrement(v),
  version: typeof v.version === 'number' ? v.version : undefined,
});

/**
 * Intègre un enregistrement distant préparé. À appeler DANS une transaction qui couvre les tables
 * synchronisées, l'outbox, `synchro` et `revisionsSynchro`. Ne lève pas pour une donnée validée par
 * `preparerDistant`.
 */
export async function integrerDistant(d: Distant, maintenant: string): Promise<Issue> {
  const cle = cleRevision(d.table, d.id);
  const valeur = d.supprime ? null : d.valeur;
  const contenu = d.supprime ? undefined : d.contenuPiece;

  if (d.table === 'audit') {
    // Ajout seul : jamais de conflit ni de remplacement.
    if (valeur) await appliquerDistant('audit', d.id, valeur);
    await noterRevision(cle, d.rev, undefined);
    return 'applique';
  }

  const [revision, entrees, local] = await Promise.all([db.revisionsSynchro.get(cle), entreesOutbox(d.table, d.id), lireLocal(d.table, d.id)]);
  const empreinteDistante = d.table === 'parametres' && valeur ? empreinteParametres(valeur) : undefined;
  const enAttente = estEnAttente(d.table, entrees, local, revision);

  if (!enAttente) {
    await appliquerDistant(d.table, d.id, valeur, contenu);
    await supprimerEntrees(d.table, d.id); // paramètres : seuls des champs locaux avaient changé
    await noterRevision(cle, d.rev, empreinteDistante);
    return 'applique';
  }
  if (jsonStable(local ?? null) === jsonStable(valeur)) {
    // Même contenu des deux côtés (ex. réponse d'un push perdue en route) : rien à résoudre.
    await supprimerEntrees(d.table, d.id);
    await noterRevision(cle, d.rev, d.table === 'parametres' && local ? empreinteParametres(local) : undefined);
    return 'identique';
  }

  const parametres = fusionnerParametres(await db.parametres.get('parametres'));
  const ctx = { poste: parametres.nomPoste, maintenant };
  const libelle = LIBELLE_TABLE[d.table];
  const auditer = (avant: unknown, apres: unknown, resume: string) =>
    ecrireAudit(ctx, { action: 'conflit_synchro', entite: ENTITE_AUDIT_DE_TABLE[d.table] ?? 'synchronisation', entiteId: d.id, resume, avant, apres });

  if (d.table === 'journees' && local && valeur) {
    // Journée : fusion, aucun événement de clôture ou de réouverture perdu ; renvoyée au serveur.
    const l = local as unknown as Journee;
    const r = valeur as unknown as Journee;
    const fusion = fusionnerJournees(l, r);
    await appliquerDistant('journees', d.id, fusion as unknown as Record<string, unknown>);
    await noterRevision(cle, d.rev, undefined);
    await auditer(
      versionRetenueJournee(l, r) === 'a' ? r : l,
      fusion,
      `Conflit de synchronisation : les deux versions de la journée du ${formaterJour(d.id)} sont fusionnées, sans perte d’événement.`,
    );
    return 'fusion';
  }

  // Une version supprimée est représentée par sa date de suppression.
  const versionLocale = local ?? { supprime: true, modifieLe: entrees.reduce((max, e) => (e.horodatage > max ? e.horodatage : max), '') };
  const versionDistante = valeur ?? { supprime: true, modifieLe: d.supprime ? d.modifieLe : '' };
  if (choisirGagnant(datee(versionLocale), datee(versionDistante)) === 'distant') {
    await appliquerDistant(d.table, d.id, valeur, contenu);
    await supprimerEntrees(d.table, d.id);
    await noterRevision(cle, d.rev, empreinteDistante);
    await auditer(versionLocale, versionDistante, `Conflit de synchronisation (${libelle}) : la version d’un autre appareil, plus récente, remplace celle de cet appareil.`);
    return 'distant';
  }
  // La version locale gagne : ses entrées d'outbox restent, elle repart avec la révision du serveur pour base.
  await noterRevision(cle, d.rev, revision?.empreinte);
  await auditer(versionDistante, versionLocale, `Conflit de synchronisation (${libelle}) : la version de cet appareil, plus récente, est conservée.`);
  return 'local';
}
