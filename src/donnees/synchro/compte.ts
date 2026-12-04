/**
 * Parcours du compte de synchronisation (spec §6.2 et §6.7) : création, connexion d'un appareil,
 * raccordement, changement de mot de passe, secours. Appelé par l'interface ; le moteur
 * (`moteur.ts`) ne connaît que l'état local.
 *
 * Règles communes :
 * - tout mot de passe est normalisé en NFC avant dérivation (même saisie sur tous les claviers) ;
 * - le nombre d'itérations lu sur le serveur est refusé en dessous de `ITERATIONS_MIN_SERVEUR`,
 *   avant toute dérivation (un serveur falsifié ne doit pas faire dériver une clé faible) ;
 * - chaque événement est tracé dans l'audit, sans mot de passe, clé ni code de secours ;
 * - la synchronisation qui suit un parcours passe par le planificateur
 *   (`demanderSynchroApresCompte`) : le parcours rend la main sans l'attendre (la progression
 *   s'affiche dans Paramètres) et renvoie sa promesse (`synchro`, qui ne rejette jamais) pour qui
 *   veut l'attendre (tests).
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
import { demanderSynchroApresCompte } from './planificateur';
import { remplirOutboxAudit, remplirOutboxComplete } from './serialisation';
import { sousVerrouSynchro } from './verrou';

/** Plancher d'itérations PBKDF2 accepté pour un compte (spec : ≥ 310 000). */
export const ITERATIONS_MIN_SERVEUR = 310_000;

/** Même règle que « Fusionner » : la démonstration ne doit pas partir vers le compte. */
export const MESSAGE_DEMO_CREATION =
  'Cet appareil contient des données de démonstration : retirez-les d’abord (Paramètres › Démonstration) avant de créer le compte.';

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

const messageErreur = (e: unknown) => (e instanceof Error ? e.message : 'Erreur de synchronisation.');

/** Promesse de synchronisation d'un parcours qui n'en lance pas. */
const AUCUNE_SYNCHRO: Promise<void> = Promise.resolve();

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

/**
 * Active la synchronisation en repartant de zéro côté local (curseur 0, aucune révision : la
 * génération et le curseur du serveur ont pu changer), clé de données comprise. Une seule
 * transaction : `preparer` (purge d'outbox) y passe AVANT que l'activation soit visible, donc avant
 * qu'un cycle puisse démarrer, et un échec n'active rien. Sous le verrou de synchronisation : jamais
 * au milieu d'un cycle d'un autre onglet (l'ancien curseur serait réécrit par-dessus).
 */
async function activerSuivi(
  cle: Uint8Array<ArrayBuffer>,
  modifs: { generation: number; appareilId: string; raccordement: 'fait' | 'premier'; compteCreeLe: string | null; derniereErreur?: string | null },
  preparer?: () => Promise<unknown>,
): Promise<void> {
  await sousVerrouSynchro(() =>
    db.transaction('rw', [db.synchro, db.revisionsSynchro, db.outbox], async () => {
      await preparer?.();
      await enregistrerCleDonnees(cle);
      await db.revisionsSynchro.clear();
      await modifierEtatSynchro({ actif: true, curseur: 0, derniereErreur: null, ignores: 0, derniereSynchroLe: null, restaurationAPropager: false, restaurationId: null, ...modifs });
    }),
  );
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

/**
 * Crée le compte et rend le code de secours dès que le serveur a le compte et que l'état local est
 * enregistré : la première synchronisation (envoi complet) est confiée au planificateur.
 *
 * Une fois le compte créé côté serveur, plus rien ne fait échouer le parcours : le code de secours,
 * affiché une seule fois, doit parvenir à l'interface. Une erreur locale est notée dans l'état
 * (`derniereErreur`). Si l'outbox n'a pas pu être remplie pour l'envoi complet, l'appareil demande
 * le raccordement (« Fusionner » la remplit à nouveau) plutôt que de passer pour synchronisé.
 */
export async function creerCompteSynchro(
  p: { codeInscription: string; motDePasse: string; nomAppareil: string } & OptionsCompte,
): Promise<{ codeSecours: string; synchro: Promise<void> }> {
  exigerLongueur(normaliser(p.motDePasse));
  if (await contientDemo()) throw new ErreurMetier('etat_invalide', MESSAGE_DEMO_CREATION);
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
  let synchro = AUCUNE_SYNCHRO;
  try {
    const { creeLe } = await clientApi().etatCompte().catch(() => ({ creeLe: undefined }));
    // Envoi complet préparé avant l'activation : le premier cycle trouve l'outbox remplie.
    let erreurOutbox: unknown = null;
    try {
      await remplirOutboxComplete();
    } catch (e) {
      erreurOutbox = e;
    }
    await activerSuivi(brute, {
      generation: rep.generation,
      appareilId: rep.appareilId,
      raccordement: erreurOutbox === null ? 'fait' : 'premier',
      compteCreeLe: creeLe ?? null,
      derniereErreur: erreurOutbox === null ? null : messageErreur(erreurOutbox),
    });
    await tracer('Compte de synchronisation créé.');
    if (erreurOutbox === null) synchro = demanderSynchroApresCompte();
  } catch (e) {
    await modifierEtatSynchro({ derniereErreur: messageErreur(e) }).catch(() => undefined);
  }
  return { codeSecours, synchro };
}

/**
 * Connecte l'appareil. Rend la main dès que l'état local est enregistré : la première réception est
 * confiée au planificateur (progression dans Paramètres). Avec des données locales, le raccordement
 * reste à choisir et aucune synchronisation n'est lancée.
 */
export async function connecterAppareil(
  p: { motDePasse: string; nomAppareil: string } & OptionsCompte,
): Promise<{ raccordementRequis: boolean; synchro: Promise<void> }> {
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
    return { raccordementRequis: false, synchro: demanderSynchroApresCompte() };
  }
  const raccordementRequis = await aDesDonneesMetier();
  await activerSuivi(
    brute,
    { generation: rep.generation, appareilId: rep.appareilId, raccordement: raccordementRequis ? 'premier' : 'fait', compteCreeLe: creeLe },
    // Appareil sans données : d'anciennes suppressions en attente ne doivent pas effacer le compte.
    raccordementRequis ? undefined : () => db.outbox.filter((o) => o.entite !== 'audit').delete(),
  );
  await tracer('Appareil connecté au compte de synchronisation.');
  return { raccordementRequis, synchro: raccordementRequis ? AUCUNE_SYNCHRO : demanderSynchroApresCompte() };
}

/**
 * Tables vidées par un raccordement : les justificatifs restent en place (les instantanés les
 * excluent par conception, les vider les perdrait définitivement).
 */
const TABLES_VIDEES = TABLES_METIER_SYNCHRO.filter((t) => t !== 'piecesJointes');
const TABLES_DEXIE_VIDEES = () => TABLES_VIDEES.map((t) => db.table(t));

/**
 * Applique le choix de raccordement puis confie la synchronisation au planificateur (sans l'attendre).
 * La réécriture se fait sous le verrou de synchronisation : elle ne s'intercale jamais dans un cycle
 * (de cet onglet ou d'un autre), qui lirait des tables à moitié vidées et enverrait des pierres
 * tombales à la place des données du compte.
 */
export async function choisirRaccordement(choix: 'fusionner' | 'remplacer'): Promise<{ synchro: Promise<void> }> {
  await sousVerrouSynchro(() => appliquerRaccordement(choix));
  await tracer(`Raccordement de l'appareil : ${choix === 'fusionner' ? 'fusion' : 'remplacement'}.`, { choix });
  return { synchro: demanderSynchroApresCompte() };
}

/** Réécriture locale d'un raccordement ; à n'appeler que sous le verrou de synchronisation. */
async function appliquerRaccordement(choix: 'fusionner' | 'remplacer'): Promise<void> {
  // Lu sous le verrou : un cycle d'un autre onglet a pu changer le raccordement entre-temps.
  const etat = await lireEtatSynchro();
  if (etat.raccordement === 'fait') {
    throw new ErreurMetier('etat_invalide', "Aucun raccordement n'est en attente pour cet appareil.");
  }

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

export async function reinitialiserMotDePasse(codeSecours: string, nouveau: string, options: OptionsCompte = {}): Promise<{ synchro: Promise<void> }> {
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
  // Le serveur a révoqué toutes les sessions : celle-ci est la nouvelle (une session expirée n'est
  // donc plus à signaler). La génération locale reste inchangée : si une restauration a eu lieu
  // ailleurs, le moteur le détectera (spec §6.8).
  await modifierEtatSynchro({ appareilId: rep.appareilId, ...(etat.derniereErreur === 'non_connecte' ? { derniereErreur: null } : {}) });
  await tracer('Mot de passe de synchronisation réinitialisé avec le code de secours.');
  return { synchro: demanderSynchroApresCompte() };
}

export async function remettreCompteAZero(codeSecours: string): Promise<void> {
  await clientApi().remiseAZero({ codeSecours });
  await oublierSynchroLocale();
  await tracer('Compte de synchronisation remis à zéro (données en ligne effacées).');
}
