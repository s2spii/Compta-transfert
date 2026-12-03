/**
 * Parcours du compte de synchronisation (spec §6.2 et §6.7) : création, connexion d'un appareil,
 * raccordement, changement de mot de passe, secours. Appelé par l'interface ; le moteur
 * (`moteur.ts`) ne connaît que l'état local.
 *
 * Règles communes :
 * - tout mot de passe est normalisé en NFC avant dérivation (même saisie sur tous les claviers) ;
 * - le nombre d'itérations lu sur le serveur est refusé en dessous de `ITERATIONS_MIN_SERVEUR`,
 *   avant toute dérivation (un serveur falsifié ne doit pas faire dériver une clé faible) ;
 * - chaque événement est tracé dans l'audit, sans mot de passe, clé ni code de secours.
 *
 * Itérations injectables (tests) : chaque fonction accepte `{ iterations?, iterationsMin? }`.
 * `iterations` règle la dérivation des nouvelles clés (défaut `ITERATIONS_SYNCHRO`) ; `iterationsMin`
 * règle le plancher accepté (défaut `ITERATIONS_MIN_SERVEUR`), qu'un test abaisse avec `iterations`.
 */
import {
  ITERATIONS_SYNCHRO,
  LONGUEUR_MIN_MOT_DE_PASSE_SYNCHRO,
  TABLES_METIER_SYNCHRO,
  TABLE_DE_ENTITE,
  type TableSynchro,
} from '@/domaine/synchro';
import { depuisBase64, octetsAleatoires, versBase64 } from '@/securite/base64';
import {
  deballerCleDonnees,
  deriverClesCompte,
  emballerCleDonnees,
  genererCleDonnees,
  genererCodeSecours,
  type ClesCompte,
} from '@/securite/clesSynchro';
import { creerInstantane } from '@/sauvegarde/instantanes';
import { journaliser } from '../audit';
import { db } from '../db';
import { ErreurMetier, ErreurValidation } from '../erreurs';
import { lireParametres } from '../parametres';
import { clientApi, ErreurApi, ErreurReseau } from './client';
import { enregistrerCleDonnees, lireCleDonneesBrute, lireEtatSynchro, modifierEtatSynchro, oublierSynchroLocale } from './etat';
import { synchroniser } from './moteur';
import { remplirOutboxAudit, remplirOutboxComplete } from './serialisation';

/** Plancher d'itérations PBKDF2 accepté pour un compte (spec : ≥ 310 000). */
export const ITERATIONS_MIN_SERVEUR = 310_000;

export interface OptionsCompte {
  /** Itérations des nouvelles clés (défaut `ITERATIONS_SYNCHRO`). */
  iterations?: number;
  /** Plancher accepté (défaut `ITERATIONS_MIN_SERVEUR`) : abaissé dans les tests seulement. */
  iterationsMin?: number;
}

const MAX_NOM_APPAREIL = 60;

const normaliser = (motDePasse: string) => motDePasse.normalize('NFC');

function exigerLongueur(motDePasse: string): void {
  if ([...motDePasse].length < LONGUEUR_MIN_MOT_DE_PASSE_SYNCHRO) {
    throw new ErreurValidation(`Le mot de passe doit contenir au moins ${LONGUEUR_MIN_MOT_DE_PASSE_SYNCHRO} caractères.`);
  }
}

function exigerIterations(iterations: number, options: OptionsCompte): void {
  const min = options.iterationsMin ?? ITERATIONS_MIN_SERVEUR;
  if (iterations < min) {
    throw new ErreurMetier('etat_invalide', 'Le serveur impose une dérivation de clé trop faible : connexion refusée par sécurité.');
  }
}

const nomAppareilValide = (nom: string) => nom.trim().slice(0, MAX_NOM_APPAREIL) || 'Appareil';

async function tracer(resume: string, apres?: unknown): Promise<void> {
  await journaliser({ action: 'synchronisation', entite: 'synchronisation', resume, ...(apres !== undefined ? { apres } : {}) });
}

/** Synchro de raccordement : une panne réseau est reprise par le planificateur, toute autre erreur remonte. */
async function synchroniserSiReseau(): Promise<void> {
  try {
    await synchroniser();
  } catch (e) {
    if (!(e instanceof ErreurReseau)) throw e;
  }
}

/**
 * Première synchro d'un compte créé ou d'un appareil connecté : le compte existe déjà côté serveur
 * (et le code de secours ne s'affiche qu'une fois), donc aucune erreur ne doit faire échouer le
 * parcours. Elle est notée dans l'état local, comme le fait le planificateur.
 */
async function synchroniserInitiale(): Promise<void> {
  try {
    await synchroniser();
  } catch (e) {
    if (e instanceof ErreurReseau) return;
    await modifierEtatSynchro({ derniereErreur: e instanceof Error ? e.message : 'Erreur de synchronisation.' });
  }
}

/** Dérive les clés d'un compte existant à partir de ce que dit le serveur (sel, itérations). */
async function clesDuServeur(motDePasse: string, options: OptionsCompte): Promise<{ cles: ClesCompte; sel: string; iterations: number; creeLe: string | null }> {
  const etat = await clientApi().etatCompte();
  if (!etat.existe || etat.sel === undefined || etat.iterations === undefined) {
    throw new ErreurMetier('introuvable', "Aucun compte de synchronisation n'existe encore.");
  }
  exigerIterations(etat.iterations, options);
  return {
    cles: await deriverClesCompte(normaliser(motDePasse), depuisBase64(etat.sel), etat.iterations),
    sel: etat.sel,
    iterations: etat.iterations,
    creeLe: etat.creeLe ?? null,
  };
}

/** Nouvelle dérivation (sel neuf) pour un nouveau mot de passe. */
async function nouvellesCles(motDePasse: string, options: OptionsCompte) {
  const iterations = options.iterations ?? ITERATIONS_SYNCHRO;
  exigerIterations(iterations, options);
  const sel = octetsAleatoires(16);
  return { cles: await deriverClesCompte(normaliser(motDePasse), sel, iterations), sel: versBase64(sel), iterations };
}

/** Repart de zéro côté local : curseur 0 et aucune révision (la génération et le curseur du serveur ont pu changer). */
async function reinitialiserSuivi(modifs: { generation: number; appareilId: string; raccordement: 'fait' | 'premier'; compteCreeLe: string | null }): Promise<void> {
  await db.revisionsSynchro.clear();
  await modifierEtatSynchro({ actif: true, curseur: 0, derniereErreur: null, ignores: 0, derniereSynchroLe: null, restaurationAPropager: false, restaurationId: null, ...modifs });
}

export async function aDesDonneesMetier(): Promise<boolean> {
  for (const t of TABLES_METIER_SYNCHRO) if ((await db.table(t).count()) > 0) return true;
  return false;
}

export async function contientDemo(): Promise<boolean> {
  for (const t of TABLES_METIER_SYNCHRO) {
    if ((await db.table(t).filter((r: { demo?: unknown }) => r.demo === true).count()) > 0) return true;
  }
  return false;
}

export async function creerCompteSynchro(
  p: { codeInscription: string; motDePasse: string; nomAppareil: string } & OptionsCompte,
): Promise<{ codeSecours: string }> {
  exigerLongueur(normaliser(p.motDePasse));
  const { cles, sel, iterations } = await nouvellesCles(p.motDePasse, p);
  const brute = genererCleDonnees();
  const codeSecours = genererCodeSecours();
  const rep = await clientApi().creerCompte({
    codeInscription: p.codeInscription,
    sel,
    iterations,
    cleConnexion: cles.cleConnexion,
    cleDonneesEmballee: await emballerCleDonnees(brute, cles.cleEmballage),
    codeSecours,
    nomAppareil: nomAppareilValide(p.nomAppareil),
  });
  const { creeLe } = await clientApi().etatCompte().catch(() => ({ creeLe: undefined }));
  await enregistrerCleDonnees(brute);
  await reinitialiserSuivi({ generation: rep.generation, appareilId: rep.appareilId, raccordement: 'fait', compteCreeLe: creeLe ?? null });
  await tracer('Compte de synchronisation créé.');
  await remplirOutboxComplete();
  await synchroniserInitiale();
  return { codeSecours };
}

export async function connecterAppareil(p: { motDePasse: string; nomAppareil: string } & OptionsCompte): Promise<{ raccordementRequis: boolean }> {
  const { cles, creeLe } = await clesDuServeur(p.motDePasse, p);
  const rep = await clientApi().connexion({ cleConnexion: cles.cleConnexion, nomAppareil: nomAppareilValide(p.nomAppareil) });
  const brute = await deballerCleDonnees(rep.cleDonneesEmballee, cles.cleEmballage);
  // Même compte, même clé : simple reconnexion (session expirée ou révoquée). Curseur, révisions,
  // génération et raccordement restent ; si une restauration a eu lieu ailleurs, le moteur
  // détectera `generation_perimee` avec la génération locale.
  const etatLocal = await lireEtatSynchro();
  const cleLocale = await lireCleDonneesBrute();
  if (etatLocal.actif && cleLocale !== null && creeLe !== null && etatLocal.compteCreeLe === creeLe) {
    await modifierEtatSynchro({ appareilId: rep.appareilId, derniereErreur: null });
    await tracer('Appareil reconnecté au compte de synchronisation.');
    await synchroniserInitiale();
    return { raccordementRequis: false };
  }
  const raccordementRequis = await aDesDonneesMetier();
  await enregistrerCleDonnees(brute);
  await reinitialiserSuivi({ generation: rep.generation, appareilId: rep.appareilId, raccordement: raccordementRequis ? 'premier' : 'fait', compteCreeLe: creeLe });
  await tracer('Appareil connecté au compte de synchronisation.');
  if (!raccordementRequis) {
    // Appareil sans données : d'anciennes suppressions en attente ne doivent pas effacer le compte.
    await db.outbox.filter((o) => o.entite !== 'audit').delete();
    await synchroniserInitiale();
  }
  return { raccordementRequis };
}

/**
 * Tables vidées par un raccordement : les justificatifs restent en place (les instantanés les
 * excluent par conception, les vider les perdrait définitivement).
 */
const TABLES_VIDEES = TABLES_METIER_SYNCHRO.filter((t) => t !== 'piecesJointes');
const TABLES_DEXIE_VIDEES = () => TABLES_VIDEES.map((t) => db.table(t));

export async function choisirRaccordement(choix: 'fusionner' | 'remplacer'): Promise<void> {
  const etat = await lireEtatSynchro();
  if (etat.raccordement === 'fait') {
    throw new ErreurMetier('etat_invalide', "Aucun raccordement n'est en attente pour cet appareil.");
  }
  const libelle = choix === 'fusionner' ? 'fusion' : 'remplacement';

  if (etat.raccordement === 'premier') {
    if (choix === 'fusionner') {
      await remplirOutboxComplete();
    } else {
      await creerInstantane('avant-restauration');
      await db.transaction('rw', [...TABLES_DEXIE_VIDEES(), db.outbox], async () => {
        for (const t of TABLES_DEXIE_VIDEES()) await t.clear();
        await db.outbox.filter((o) => o.entite !== 'audit').delete();
      });
      await remplirOutboxAudit();
    }
  } else {
    const generation = (await clientApi().etatCompte()).generation;
    if (generation === undefined) throw new ErreurMetier('introuvable', "Aucun compte de synchronisation n'existe plus.");
    await creerInstantane('avant-restauration');
    await db.transaction('rw', [...TABLES_DEXIE_VIDEES(), db.outbox, db.revisionsSynchro, db.synchro], async () => {
      const enAttente: { table: TableSynchro; ligne: unknown }[] = [];
      if (choix === 'fusionner') {
        for (const o of await db.outbox.toArray()) {
          const table = TABLE_DE_ENTITE[o.entite];
          if (!(TABLES_VIDEES as readonly string[]).includes(table)) continue;
          const ligne: unknown = await db.table(table).get(o.entiteId);
          if (ligne !== undefined) enAttente.push({ table, ligne });
        }
      } else {
        await db.outbox.filter((o) => o.entite !== 'audit').delete();
      }
      for (const t of TABLES_DEXIE_VIDEES()) await t.clear();
      await db.revisionsSynchro.clear();
      await modifierEtatSynchro({ generation, curseur: 0 });
      for (const { table, ligne } of enAttente) await db.table(table).put(ligne);
    });
    await remplirOutboxAudit();
  }

  await modifierEtatSynchro({ raccordement: 'fait', restaurationAPropager: false, restaurationId: null });
  await tracer(`Raccordement de l'appareil : ${libelle}.`, { choix });
  await synchroniserSiReseau();
}

export async function deconnecterAppareil(): Promise<void> {
  try {
    await clientApi().deconnexion();
  } catch (e) {
    // Hors ligne ou session déjà révoquée : l'appareil oublie quand même le compte.
    if (!(e instanceof ErreurReseau) && !(e instanceof ErreurApi)) throw e;
  }
  await oublierSynchroLocale();
  await tracer("Appareil déconnecté du compte de synchronisation.");
}

export async function changerMotDePasseSynchro(ancien: string, nouveau: string, options: OptionsCompte = {}): Promise<void> {
  exigerLongueur(normaliser(nouveau));
  const brute = await lireCleDonneesBrute();
  if (!brute) throw new ErreurMetier('etat_invalide', "Cet appareil n'est pas connecté au compte.");
  const { cles: anciennes } = await clesDuServeur(ancien, options);
  const neuves = await nouvellesCles(nouveau, options);
  await clientApi().changerMotDePasse({
    ancienneCleConnexion: anciennes.cleConnexion,
    sel: neuves.sel,
    iterations: neuves.iterations,
    cleConnexion: neuves.cles.cleConnexion,
    cleDonneesEmballee: await emballerCleDonnees(brute, neuves.cles.cleEmballage),
  });
  await tracer('Mot de passe de synchronisation changé.');
}

export async function reinitialiserMotDePasse(codeSecours: string, nouveau: string, options: OptionsCompte = {}): Promise<void> {
  exigerLongueur(normaliser(nouveau));
  const brute = await lireCleDonneesBrute();
  if (!brute) throw new ErreurMetier('etat_invalide', 'Aucun appareil connecté : utilisez la remise à zéro du compte.');
  const etat = await lireEtatSynchro();
  const serveur = await clientApi().etatCompte();
  if (!serveur.existe || serveur.creeLe === undefined || serveur.creeLe !== etat.compteCreeLe) {
    throw new ErreurMetier(
      'etat_invalide',
      'Le compte en ligne a été recréé depuis la dernière connexion de cet appareil : connectez cet appareil avec le nouveau mot de passe.',
    );
  }
  const neuves = await nouvellesCles(nouveau, options);
  const nom = nomAppareilValide((await lireParametres()).nomPoste);
  const rep = await clientApi().secours({
    codeSecours,
    sel: neuves.sel,
    iterations: neuves.iterations,
    cleConnexion: neuves.cles.cleConnexion,
    cleDonneesEmballee: await emballerCleDonnees(brute, neuves.cles.cleEmballage),
    nomAppareil: nom,
  });
  // Le serveur a révoqué toutes les sessions : celle-ci est la nouvelle. La génération locale reste
  // inchangée : si une restauration a eu lieu ailleurs, le moteur le détectera (spec §6.8).
  await modifierEtatSynchro({ appareilId: rep.appareilId });
  await tracer('Mot de passe de synchronisation réinitialisé avec le code de secours.');
}

export async function remettreCompteAZero(codeSecours: string): Promise<void> {
  await clientApi().remiseAZero({ codeSecours });
  await oublierSynchroLocale();
  await tracer('Compte de synchronisation remis à zéro (données en ligne effacées).');
}
