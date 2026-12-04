/**
 * Moteur de synchronisation (spec §6.4 à §6.7) : un cycle tire les changements du serveur page par
 * page, puis envoie l'outbox. Les enregistrements sont chiffrés de bout en bout ; le serveur ne voit
 * que des paquets opaques. La résolution des conflits est dans `conflits.ts`.
 *
 * Garanties :
 * - une écriture locale faite pendant un cycle n'est jamais perdue ni marquée envoyée à tort :
 *   seules les entrées d'outbox d'identifiant ≤ `idMax` (relevé au début du push) sont supprimées
 *   après acceptation, et un conflit se résout contre l'état local relu dans la transaction ;
 * - le curseur n'avance jamais au-delà d'un enregistrement non appliqué : il est écrit dans la
 *   transaction qui applique la page ; un justificatif dont le téléchargement échoue arrête le
 *   cycle avec le curseur juste avant lui ;
 * - une donnée distante illisible ou invalide est ignorée et comptée (`ignores`), le reste passe ;
 *   si une modification locale de cet enregistrement attend, la version serveur n'est jamais
 *   écrasée : la modification reste en attente et l'état porte `ERREUR_DONNEE_DISTANTE_INVALIDE` ;
 * - la révision serveur de chaque enregistrement est mémorisée : le pull saute l'écho des envois
 *   de l'appareil (sinon une modification locale ultérieure passerait pour un conflit).
 */
import { TABLE_DE_ENTITE, TABLES_SYNCHRO, TAILLE_MAX_CONTENU, TAILLE_MAX_LOT, type Changement, type TableSynchro } from '@/domaine/synchro';
import type { OutboxSynchro } from '@/domaine/types';
import { chiffrerEnregistrement } from '@/securite/paquetSynchro';
import { db } from '../db';
import { ErreurMetier } from '../erreurs';
import { clientApi, ErreurApi, type ClientApi } from './client';
import {
  empreinteParametres,
  estConflit,
  integrerDistant,
  modificationEnAttente,
  noterRevision,
  parametresModifies,
  preparerDistant,
  supprimerEntrees,
  type Distant,
} from './conflits';
import { cleRevision, lireCleDonnees, lireEtatSynchro, modifierEtatSynchro } from './etat';
import { envoyerContenuPiece } from './pieces';
import { propagerRestaurationEnAttente } from './propagationRestauration';
import { ErreurDonneeDistante, lireLocal } from './serialisation';
import { sousVerrouSynchro } from './verrou';

export interface ResultatSynchro {
  recus: number;
  envoyes: number;
  conflits: number;
  ignores: number;
  termineLe: string;
}

/** Le compte a été restauré depuis un autre appareil (spec §6.8) : un raccordement est à choisir. */
export class ErreurGenerationPerimee extends ErreurMetier {
  constructor() {
    super('generation_perimee', 'Les données du compte ont été restaurées depuis un autre appareil : choisissez comment raccorder cet appareil.');
    this.name = 'ErreurGenerationPerimee';
  }
}

/** Raccordement (premier, ou après une restauration ailleurs) à choisir avant toute synchro. */
export class ErreurRaccordementRequis extends ErreurMetier {
  constructor() {
    super('etat_invalide', 'Choisissez comment raccorder cet appareil avant de synchroniser.');
    this.name = 'ErreurRaccordementRequis';
  }
}

/**
 * `derniereErreur` quand une version serveur illisible (écrite par une application plus récente ?)
 * bloque l'envoi d'une modification locale : l'interface invite à mettre l'application à jour.
 */
export const ERREUR_DONNEE_DISTANTE_INVALIDE = 'donnee_distante_invalide';

export interface OptionsSynchro {
  client?: ClientApi;
  maintenant?: () => Date;
  /** Appelée après chaque page reçue et chaque lot envoyé (barre de progression, spec §6.7). */
  progression?: (p: { recus: number; envoyes: number }) => void;
}

/** Tours de push par cycle (une version locale gagnante ou fusionnée repart au tour suivant). */
const MAX_TOURS_PUSH = 3;
/** Borne de `schemaRequetePush` : changements par requête. */
const MAX_CHANGEMENTS_PAR_LOT = 500;
/** Octets réservés à l'enveloppe JSON d'une requête, puis de chaque changement (clés, table, revBase…). */
const ENVELOPPE_LOT = 1024;
const ENVELOPPE_CHANGEMENT = 128;
/** Contenu de justificatifs gardé en mémoire avant d'appliquer une page (téléphone, photos de plusieurs Mo). */
const MAX_OCTETS_PIECES_PAR_PAGE = 32 * 1024 * 1024;

interface Cycle {
  client: ClientApi;
  cle: CryptoKey;
  generation: number;
  maintenant: () => Date;
  progression: OptionsSynchro['progression'];
  compteurs: Omit<ResultatSynchro, 'termineLe'>;
  /**
   * Enregistrements dont la version serveur est illisible alors qu'une modification locale attend :
   * jamais envoyés pendant ce cycle (voir `ERREUR_DONNEE_DISTANTE_INVALIDE`).
   */
  bloques: Set<string>;
}

const tablesCycle = () => [...TABLES_SYNCHRO.map((t) => db.table(t)), db.outbox, db.synchro, db.revisionsSynchro];

function signalerProgression(c: Cycle): void {
  c.progression?.({ recus: c.compteurs.recus, envoyes: c.compteurs.envoyes });
}

/**
 * Version serveur illisible face à une modification locale en attente (le plus souvent : une
 * application plus ancienne que celle de l'autre appareil). Elle n'est jamais écrasée : la
 * modification locale reste en attente, sans révision notée, et l'enregistrement n'est plus envoyé
 * pendant le cycle. L'erreur reste affichée jusqu'à un cycle qui ne rencontre plus ce cas.
 */
function bloquer(c: Cycle, table: TableSynchro, id: string): void {
  c.bloques.add(cleRevision(table, id));
}

// ─── Pull ───────────────────────────────────────────────────────────────────

type Prepare = { rev: number } & ({ etat: 'connu' } | { etat: 'ignore'; table: TableSynchro; id: string } | { etat: 'pret'; distant: Distant });

async function tirer(c: Cycle): Promise<void> {
  let curseur = (await lireEtatSynchro()).curseur;
  for (;;) {
    const page = await c.client.pull(curseur, c.generation);
    const connues = await db.revisionsSynchro.bulkGet(page.enregistrements.map((e) => cleRevision(e.table, e.id)));
    const prepares: Prepare[] = [];
    let arret: { erreur: unknown } | null = null;
    let octetsPieces = 0;
    for (const [i, e] of page.enregistrements.entries()) {
      // Assez de justificatifs en mémoire : la suite de la page sera relue au tour suivant.
      if (octetsPieces >= MAX_OCTETS_PIECES_PAR_PAGE) break;
      // Révision déjà connue : écho d'un envoi de cet appareil, ou enregistrement déjà appliqué.
      if ((connues[i]?.rev ?? 0) >= e.rev) {
        prepares.push({ rev: e.rev, etat: 'connu' });
        continue;
      }
      try {
        const distant = await preparerDistant(e, c.cle, c.client);
        if (!distant.supprime) octetsPieces += distant.contenuPiece?.size ?? 0;
        prepares.push({ rev: e.rev, etat: 'pret', distant });
      } catch (erreur) {
        if (!(erreur instanceof ErreurDonneeDistante)) {
          arret = { erreur };
          break;
        }
        prepares.push({ rev: e.rev, etat: 'ignore', table: e.table, id: e.id });
      }
    }
    // Page traitée en partie (arrêt réseau, plafond mémoire) : le curseur s'arrête au dernier
    // enregistrement traité ; les suivants, dont celui qui a échoué, seront relus.
    const complete = prepares.length === page.enregistrements.length;
    const nouveauCurseur = complete ? page.curseur : (prepares.at(-1)?.rev ?? curseur);
    const bilan = await db.transaction('rw', tablesCycle(), async () => {
      const b = { recus: 0, conflits: 0, ignores: 0, bloques: 0 };
      for (const p of prepares) {
        if (p.etat === 'ignore') {
          // Illisible : sauté et compté, sauf si une modification locale attend (jamais écrasée).
          if (await modificationEnAttente(p.table, p.id)) {
            bloquer(c, p.table, p.id);
            b.bloques += 1;
          } else b.ignores += 1;
        }
        if (p.etat !== 'pret') continue;
        const issue = await integrerDistant(p.distant, c.maintenant().toISOString());
        b.recus += 1;
        if (estConflit(issue)) b.conflits += 1;
      }
      const etat = await lireEtatSynchro();
      await modifierEtatSynchro({
        curseur: nouveauCurseur,
        ignores: etat.ignores + b.ignores,
        ...(b.bloques > 0 ? { derniereErreur: ERREUR_DONNEE_DISTANTE_INVALIDE } : {}),
      });
      return b;
    });
    c.compteurs.recus += bilan.recus;
    c.compteurs.conflits += bilan.conflits;
    c.compteurs.ignores += bilan.ignores;
    signalerProgression(c);
    if (arret !== null) throw arret.erreur;
    if (complete && page.termine) return;
    curseur = nouveauCurseur;
  }
}

// ─── Push ───────────────────────────────────────────────────────────────────

interface Groupe {
  table: TableSynchro;
  id: string;
  /** Horodatage de la dernière écriture en attente (date d'une suppression locale). */
  dernierHorodatage: string;
}

interface Envoi {
  changement: Changement;
  empreinte: string | undefined;
  octets: number;
}

/** Un groupe par enregistrement (le serveur refuse un lot qui le contient deux fois), dans l'ordre de l'outbox. */
function grouper(entrees: readonly OutboxSynchro[]): Groupe[] {
  const groupes = new Map<string, Groupe>();
  for (const e of entrees) {
    const table = TABLE_DE_ENTITE[e.entite];
    const cle = cleRevision(table, e.entiteId);
    const groupe = groupes.get(cle);
    if (!groupe) groupes.set(cle, { table, id: e.entiteId, dernierHorodatage: e.horodatage });
    else if (e.horodatage > groupe.dernierHorodatage) groupe.dernierHorodatage = e.horodatage;
  }
  return [...groupes.values()];
}

/** Changement à envoyer pour un enregistrement, d'après son état local ACTUEL ; `null` s'il n'y a rien à envoyer. */
async function preparerEnvoi(c: Cycle, g: Groupe, idMax: number): Promise<Envoi | null> {
  const cle = cleRevision(g.table, g.id);
  if (c.bloques.has(cle)) return null; // entrées gardées, voir `bloquer`
  const revision = await db.revisionsSynchro.get(cle);
  let valeur: Record<string, unknown> | undefined;
  if (g.table === 'piecesJointes') {
    const piece = await db.piecesJointes.get(g.id);
    if (piece) {
      // Le contenu part avant l'enregistrement : un appareil qui reçoit les métadonnées trouve ses morceaux.
      const morceaux = await envoyerContenuPiece(c.client, c.cle, piece, c.generation);
      const { contenu: _contenu, ...meta } = piece;
      valeur = { ...meta, morceaux };
    }
  } else {
    valeur = await lireLocal(g.table, g.id);
  }

  const sansObjet =
    (g.table === 'parametres' && !parametresModifies(valeur, revision)) || // seuls des champs locaux ont changé
    ((g.table === 'audit' || g.table === 'parametres') && valeur === undefined); // jamais de pierre tombale pour eux
  if (sansObjet) {
    await db.transaction('rw', db.outbox, () => supprimerEntrees(g.table, g.id, idMax));
    return null;
  }

  // Pierre tombale datée de la suppression locale : « la plus récente gagne » reste juste chez les autres appareils.
  const contenu = await chiffrerEnregistrement(c.cle, g.table, g.id, valeur ?? { modifieLe: g.dernierHorodatage || c.maintenant().toISOString() });
  if (contenu.length > TAILLE_MAX_CONTENU) {
    // Le serveur refuserait tout le lot : cet enregistrement reste en attente, le reste part.
    console.warn(`Synchronisation : enregistrement trop volumineux pour être envoyé (${g.table}).`);
    return null;
  }
  return {
    changement: { table: g.table, id: g.id, revBase: revision?.rev ?? 0, supprime: valeur === undefined, contenu },
    empreinte: g.table === 'parametres' && valeur ? empreinteParametres(valeur) : undefined,
    octets: contenu.length + new TextEncoder().encode(g.id).length + ENVELOPPE_CHANGEMENT,
  };
}

/** Envoie un lot et intègre les réponses ; renvoie vrai si des enregistrements sont à renvoyer au tour suivant. */
async function envoyerLot(c: Cycle, lot: readonly Envoi[], idMax: number): Promise<boolean> {
  const reponse = await c.client.push({ generation: c.generation, changements: lot.map((e) => e.changement) });
  const envois = new Map(lot.map((e) => [cleRevision(e.changement.table, e.changement.id), e]));

  // Versions serveur des conflits, préparées hors transaction ; `null` : illisible.
  const actuels = new Map<string, Distant | null>();
  let arret: { erreur: unknown } | null = null;
  for (const r of reponse.resultats) {
    if (r.statut !== 'conflit') continue;
    try {
      actuels.set(cleRevision(r.table, r.id), await preparerDistant(r.actuel, c.cle, c.client));
    } catch (erreur) {
      if (!(erreur instanceof ErreurDonneeDistante)) {
        arret = { erreur };
        break;
      }
      actuels.set(cleRevision(r.table, r.id), null);
    }
  }

  const bilan = await db.transaction('rw', tablesCycle(), async () => {
    const b = { envoyes: 0, conflits: 0, bloques: 0, aRenvoyer: false };
    for (const r of reponse.resultats) {
      const cle = cleRevision(r.table, r.id);
      const envoi = envois.get(cle);
      if (!envoi) continue;
      if (r.statut === 'accepte') {
        await noterRevision(cle, r.rev, envoi.empreinte);
        // Les entrées écrites depuis le début du push (> idMax) restent : elles partiront au cycle suivant.
        await supprimerEntrees(r.table, r.id, idMax);
        b.envoyes += 1;
        continue;
      }
      if (!actuels.has(cle)) continue; // non préparé (arrêt) : revu au prochain cycle
      const actuel = actuels.get(cle);
      if (!actuel) {
        // Version serveur illisible : jamais écrasée (révision non notée, entrées gardées, plus d'envoi ce cycle).
        bloquer(c, r.table, r.id);
        b.bloques += 1;
        continue;
      }
      const issue = await integrerDistant(actuel, c.maintenant().toISOString());
      if (estConflit(issue)) b.conflits += 1;
      if (issue === 'local' || issue === 'fusion') b.aRenvoyer = true;
    }
    if (b.bloques > 0) await modifierEtatSynchro({ derniereErreur: ERREUR_DONNEE_DISTANTE_INVALIDE });
    return b;
  });
  c.compteurs.envoyes += bilan.envoyes;
  c.compteurs.conflits += bilan.conflits;
  signalerProgression(c);
  if (arret !== null) throw arret.erreur;
  return bilan.aRenvoyer;
}

async function pousser(c: Cycle): Promise<void> {
  // Seules les entrées présentes au début du push sont traitées par ce cycle.
  const idMax = await db.outbox.toCollection().lastKey();
  if (typeof idMax !== 'number') return;
  for (let tour = 0; tour < MAX_TOURS_PUSH; tour += 1) {
    const groupes = grouper(await db.outbox.where('id').belowOrEqual(idMax).toArray());
    let aRenvoyer = false;
    let lot: Envoi[] = [];
    let octets = ENVELOPPE_LOT;
    for (const g of groupes) {
      const envoi = await preparerEnvoi(c, g, idMax);
      if (!envoi) continue;
      if (lot.length >= MAX_CHANGEMENTS_PAR_LOT || octets + envoi.octets > TAILLE_MAX_LOT) {
        aRenvoyer = (await envoyerLot(c, lot, idMax)) || aRenvoyer;
        lot = [];
        octets = ENVELOPPE_LOT;
      }
      lot.push(envoi);
      octets += envoi.octets;
    }
    if (lot.length > 0) aRenvoyer = (await envoyerLot(c, lot, idMax)) || aRenvoyer;
    if (!aRenvoyer) return;
  }
}

// ─── Cycle ──────────────────────────────────────────────────────────────────

async function executerCycle(options: OptionsSynchro): Promise<ResultatSynchro> {
  const etat = await lireEtatSynchro();
  if (!etat.actif) throw new ErreurMetier('etat_invalide', 'Synchronisation non activée.');
  if (etat.raccordement !== 'fait') throw new ErreurRaccordementRequis();
  const cle = await lireCleDonnees();
  if (!cle) throw new ErreurMetier('etat_invalide', 'Clé de données absente : reconnectez cet appareil.');
  const c: Cycle = {
    client: options.client ?? clientApi(),
    cle,
    generation: etat.generation,
    maintenant: options.maintenant ?? (() => new Date()),
    progression: options.progression,
    compteurs: { recus: 0, envoyes: 0, conflits: 0, ignores: 0 },
    bloques: new Set(),
  };
  try {
    // Restauration locale non encore transmise (échec réseau précédent) : d'abord le serveur.
    if (etat.restaurationAPropager) {
      await propagerRestaurationEnAttente(c.client);
      c.generation = (await lireEtatSynchro()).generation;
    }
    await tirer(c);
    await pousser(c);
  } catch (erreur) {
    if (erreur instanceof ErreurApi && erreur.statut === 401) {
      // Session expirée ou révoquée : « Reconnectez cet appareil », l'outbox est conservée.
      await modifierEtatSynchro({ derniereErreur: 'non_connecte' });
    } else if (erreur instanceof ErreurApi && erreur.code === 'generation_perimee') {
      // Restauration locale en attente doublée par une autre restauration : le choix Fusionner / Remplacer la protège par un instantané.
      await modifierEtatSynchro({ raccordement: 'generation', ...(etat.restaurationAPropager ? { derniereErreur: 'restauration_concurrente' } : {}) });
      throw new ErreurGenerationPerimee();
    }
    throw erreur; // réseau et autres : état inchangé
  }
  const termineLe = c.maintenant().toISOString();
  await modifierEtatSynchro({ derniereSynchroLe: termineLe, derniereErreur: c.bloques.size > 0 ? ERREUR_DONNEE_DISTANTE_INVALIDE : null });
  return { ...c.compteurs, termineLe };
}

/**
 * Lance un cycle de synchronisation, sous le verrou de synchronisation (`verrou.ts`) : un seul cycle
 * à la fois dans l'onglet et entre onglets, jamais pendant une réécriture en masse (raccordement,
 * restauration). Un appel pendant un cycle attend sa fin. Ne jamais l'appeler sous ce verrou.
 */
export function synchroniser(options: OptionsSynchro = {}): Promise<ResultatSynchro> {
  return sousVerrouSynchro(() => executerCycle(options));
}
