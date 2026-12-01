/**
 * Lecture et validation d'un fichier de sauvegarde (JSON, ZIP ou chiffré).
 *
 * Toute donnée lue est validée par les schémas Zod du domaine, enregistrement par
 * enregistrement ; un fichier invalide, tronqué ou d'une version de format inconnue est refusé
 * avec un message clair, SANS rien modifier en base.
 */
import { z } from 'zod';
import { db } from '@/donnees/db';
import { ErreurValidation, type ProblemeValidation } from '@/donnees/erreurs';
import { jourLocal, normaliserDateHeure } from '@/domaine/dates';
import { empreinteOperation, referenceDoublon } from '@/domaine/doublons';
import { fusionnerParametres } from '@/domaine/parametres';
import {
  messagesErreurZod,
  schemaAuditEntree,
  schemaDateHeure,
  schemaDepot,
  schemaImportLot,
  schemaJournee,
  schemaOperation,
  schemaOutboxSynchro,
  estTypeMimeStockable,
  schemaPieceJointe,
  schemaProfilImport,
  TYPE_MIME_TELECHARGEMENT_SEUL,
} from '@/domaine/schemas';
import type { Depot, Operation, Parametres, PieceJointe } from '@/domaine/types';
import { depuisBase64 } from '@/securite/base64';
import { dechiffrer, estEnveloppeChiffree, lireEnveloppe, type EnveloppeChiffree } from '@/securite/chiffrement';
import {
  empreinteSha256,
  FICHIER_DONNEES_ZIP,
  FORMAT_SAUVEGARDE,
  LIBELLES_TABLES,
  TABLES_SAUVEGARDEES,
  TAILLE_MAX_SAUVEGARDE_OCTETS,
  VERSION_FORMAT_SAUVEGARDE,
  type DonneesTables,
  type MetaSauvegarde,
  type PieceRetypee,
  type SauvegardeValidee,
  type TableSauvegardee,
} from './format';

export type FichierSauvegarde =
  | { chiffre: true; enveloppe: EnveloppeChiffree; /** SHA-256 du fichier chiffré (à transmettre au déchiffrement). */ empreinteFichier: string }
  | { chiffre: false; sauvegarde: SauvegardeValidee };

/** Nombre maximal de problèmes détaillés dans le message d'erreur. */
const PROBLEMES_AFFICHES = 6;

const SIGNATURE_ZIP = [0x50, 0x4b, 0x03, 0x04] as const;

const schemaMeta = z.object({
  format: z.literal(FORMAT_SAUVEGARDE),
  versionFormat: z.int().positive(),
  versionSchema: z.int().positive(),
  versionApp: z.string().max(50),
  creeLe: schemaDateHeure,
  poste: z.string().max(100),
  piecesJointes: z.enum(['integrees', 'fichiers', 'exclues']),
  compteurs: z.record(z.enum(TABLES_SAUVEGARDEES as [TableSauvegardee, ...TableSauvegardee[]]), z.int().nonnegative()),
});

const schemaPieceSerialisee = schemaPieceJointe.omit({ contenu: true }).extend({
  contenuBase64: z.string().optional(),
  fichier: z.string().max(400).optional(),
});

/** Schéma de validation de chaque table (sauf pièces jointes et paramètres, traités à part). */
const SCHEMAS: { [T in Exclude<TableSauvegardee, 'piecesJointes' | 'parametres'>]: z.ZodType<DonneesTables[T][number]> } = {
  operations: schemaOperation,
  depots: schemaDepot,
  journees: schemaJournee,
  importLots: schemaImportLot,
  profilsImport: schemaProfilImport,
  audit: schemaAuditEntree,
  outbox: schemaOutboxSynchro,
};

/** Clé primaire de chaque table (contrôle d'unicité). */
const CLES: Record<TableSauvegardee, string> = {
  operations: 'id',
  depots: 'id',
  piecesJointes: 'id',
  journees: 'jour',
  importLots: 'id',
  profilsImport: 'id',
  audit: 'id',
  outbox: 'id',
  parametres: 'cle',
};

type LecteurFichier = (chemin: string) => Promise<Uint8Array<ArrayBuffer> | null>;

/**
 * Revue #10 : champs dérivés d'une opération ou d'un dépôt restauré.
 * - `dateHeure` est normalisée en ISO UTC (un décalage `-05:00` fausserait le tri et les index) ;
 * - `jour` doit être le jour local de cette date : sinon le fichier a été altéré (ou produit dans
 *   un autre fuseau horaire) et l'enregistrement tomberait dans une autre journée → refus ;
 * - `refNormalisee` et `empreinte` (opérations) sont recalculées (index de doublons).
 * Renvoie un message d'erreur, ou `null` si l'enregistrement est cohérent.
 */
function normaliserDerives(element: Operation | Depot, operation: boolean): string | null {
  const dateHeure = normaliserDateHeure(element.dateHeure);
  const jour = jourLocal(dateHeure);
  if (jour !== element.jour) {
    return `le jour ${element.jour} ne correspond pas à la date ${element.dateHeure} (jour ${jour}) : fichier altéré ou produit dans un autre fuseau horaire.`;
  }
  element.dateHeure = dateHeure;
  if (operation) {
    const op = element as Operation;
    op.refNormalisee = referenceDoublon(op);
    op.empreinte = empreinteOperation(op);
  }
  return null;
}

function estObjet(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function illisible(): ErreurValidation {
  return new ErreurValidation('Fichier illisible : ce n’est ni une sauvegarde JSON ni une archive ZIP de Compta-Transfert.');
}

function analyserJson(octets: Uint8Array): unknown {
  let texte: string;
  try {
    texte = new TextDecoder('utf-8', { fatal: true }).decode(octets);
  } catch {
    throw illisible();
  }
  try {
    return JSON.parse(texte.replace(/^\uFEFF/, '')) as unknown;
  } catch {
    throw illisible();
  }
}

function estZip(octets: Uint8Array): boolean {
  return SIGNATURE_ZIP.every((o, i) => octets[i] === o);
}

function verifierEntete(brut: unknown): MetaSauvegarde {
  const meta = estObjet(brut) ? brut.meta : undefined;
  if (!estObjet(meta) || meta.format !== FORMAT_SAUVEGARDE) {
    throw new ErreurValidation('Ce fichier n’est pas une sauvegarde Compta-Transfert.');
  }
  const { versionFormat, versionSchema } = meta;
  if (typeof versionFormat === 'number' && versionFormat > VERSION_FORMAT_SAUVEGARDE) {
    throw new ErreurValidation(
      `Sauvegarde au format version ${versionFormat}, plus récent que cette application (version ${VERSION_FORMAT_SAUVEGARDE}) : mettez l’application à jour avant de restaurer.`,
    );
  }
  if (typeof versionSchema === 'number' && versionSchema > db.verno) {
    throw new ErreurValidation(
      `Sauvegarde produite avec une base de données plus récente (version ${versionSchema}) : mettez l’application à jour avant de restaurer.`,
    );
  }
  const resultat = schemaMeta.safeParse(meta);
  if (!resultat.success) {
    throw new ErreurValidation(`En-tête de sauvegarde invalide : ${messagesErreurZod(resultat.error).slice(0, 3).join(' ; ')}`);
  }
  return resultat.data;
}

function lever(problemes: ProblemeValidation[]): never {
  const affiches = problemes.slice(0, PROBLEMES_AFFICHES);
  if (problemes.length > PROBLEMES_AFFICHES) {
    affiches.push({ chemin: '', message: `… et ${problemes.length - PROBLEMES_AFFICHES} autre(s) problème(s).` });
  }
  throw new ErreurValidation(affiches);
}

/** Longueur maximale du type d'origine conservé dans la trace d'un retypage. */
const LONGUEUR_MAX_TYPE_ORIGINE = 100;

/**
 * Revue K (D-16) : un justificatif d'un type hors liste blanche (GIF, BMP, AVIF, TIFF… joint
 * avant D-19, ou tout autre type) n'empêche plus la restauration : il est RETYPÉ
 * `application/octet-stream` (téléchargement seul, jamais affiché ni ouvert) ; le type d'origine
 * est noté dans `retypage`. Renvoie l'enregistrement à valider.
 */
function retyperHorsListe(brut: unknown, retypage: { origine: string }): unknown {
  if (!estObjet(brut) || typeof brut.typeMime !== 'string' || estTypeMimeStockable(brut.typeMime)) return brut;
  retypage.origine = brut.typeMime.slice(0, LONGUEUR_MAX_TYPE_ORIGINE);
  return { ...brut, typeMime: TYPE_MIME_TELECHARGEMENT_SEUL };
}

async function reconstituerPiece(
  brut: unknown,
  numero: number,
  lireFichier: LecteurFichier | undefined,
  problemes: ProblemeValidation[],
  retypees: PieceRetypee[],
): Promise<PieceJointe | null> {
  const prefixe = `Pièce jointe n° ${numero}`;
  const retypage = { origine: '' };
  const serialisee = schemaPieceSerialisee.safeParse(retyperHorsListe(brut, retypage));
  if (!serialisee.success) {
    problemes.push({ chemin: '', message: `${prefixe} : ${messagesErreurZod(serialisee.error)[0] ?? 'invalide'}` });
    return null;
  }
  const { contenuBase64, fichier, ...meta } = serialisee.data;
  let octets: Uint8Array<ArrayBuffer> | null;
  if (contenuBase64 !== undefined) {
    try {
      octets = depuisBase64(contenuBase64);
    } catch {
      problemes.push({ chemin: '', message: `${prefixe} (« ${meta.nom} ») : contenu illisible.` });
      return null;
    }
  } else if (fichier !== undefined && lireFichier) {
    octets = await lireFichier(fichier);
    if (!octets) {
      problemes.push({ chemin: '', message: `${prefixe} (« ${meta.nom} ») : fichier « ${fichier} » absent de l’archive.` });
      return null;
    }
  } else {
    problemes.push({ chemin: '', message: `${prefixe} (« ${meta.nom} ») : contenu absent du fichier.` });
    return null;
  }
  if (octets.length !== meta.tailleOctets) {
    problemes.push({ chemin: '', message: `${prefixe} (« ${meta.nom} ») : taille incohérente, fichier altéré.` });
    return null;
  }
  const piece = schemaPieceJointe.safeParse({ ...meta, contenu: new Blob([octets], { type: meta.typeMime }) });
  if (!piece.success) {
    problemes.push({ chemin: '', message: `${prefixe} : ${messagesErreurZod(piece.error)[0] ?? 'invalide'}` });
    return null;
  }
  if (retypage.origine !== '') retypees.push({ id: piece.data.id, nom: piece.data.nom, typeMimeOrigine: retypage.origine });
  return piece.data;
}

/**
 * Valide un document de sauvegarde déjà analysé (objet JSON). `lireFichier` fournit le contenu
 * des pièces jointes d'une archive ZIP.
 */
export async function validerSauvegarde(brut: unknown, lireFichier?: LecteurFichier): Promise<SauvegardeValidee> {
  const meta = verifierEntete(brut);
  const tablesBrutes = (brut as { tables?: unknown }).tables;
  if (!estObjet(tablesBrutes)) throw new ErreurValidation('Sauvegarde invalide : aucune table de données.');

  const problemes: ProblemeValidation[] = [];
  const tables = {} as DonneesTables;
  const piecesRetypees: PieceRetypee[] = [];

  for (const t of TABLES_SAUVEGARDEES) {
    const liste = tablesBrutes[t] ?? [];
    if (!Array.isArray(liste)) {
      problemes.push({ chemin: t, message: `${LIBELLES_TABLES[t]} : liste attendue.` });
      continue;
    }
    if (liste.length !== meta.compteurs[t]) {
      problemes.push({
        chemin: t,
        message: `Sauvegarde incomplète : ${LIBELLES_TABLES[t].toLowerCase()} — ${liste.length} enregistrement(s) trouvé(s) au lieu de ${meta.compteurs[t]}. Le fichier est peut-être tronqué.`,
      });
      continue;
    }

    if (t === 'piecesJointes') {
      const pieces: PieceJointe[] = [];
      for (const [i, element] of (liste as unknown[]).entries()) {
        const piece = await reconstituerPiece(element, i + 1, lireFichier, problemes, piecesRetypees);
        if (piece) pieces.push(piece);
      }
      tables.piecesJointes = pieces;
    } else if (t === 'parametres') {
      if (liste.length > 1) problemes.push({ chemin: t, message: 'Paramètres : un seul enregistrement attendu.' });
      const parametres: Parametres[] = [];
      for (const element of liste as unknown[]) {
        if (!estObjet(element) || element.cle !== 'parametres') problemes.push({ chemin: t, message: 'Paramètres : enregistrement invalide.' });
        // Fusion tolérante : chaque champ est validé (Zod) et complété par sa valeur par défaut.
        else parametres.push(fusionnerParametres(element));
      }
      tables.parametres = parametres;
    } else {
      const schema = SCHEMAS[t] as z.ZodType;
      const valides: unknown[] = [];
      for (const [i, element] of (liste as unknown[]).entries()) {
        const resultat = schema.safeParse(element);
        const incoherence =
          resultat.success && (t === 'operations' || t === 'depots') ? normaliserDerives(resultat.data as Operation | Depot, t === 'operations') : null;
        if (incoherence !== null) problemes.push({ chemin: t, message: `${LIBELLES_TABLES[t]}, enregistrement n° ${i + 1} : ${incoherence}` });
        else if (resultat.success) valides.push(resultat.data);
        else {
          for (const message of messagesErreurZod(resultat.error).slice(0, 2)) {
            problemes.push({ chemin: t, message: `${LIBELLES_TABLES[t]}, enregistrement n° ${i + 1} : ${message}` });
          }
        }
      }
      (tables as unknown as Record<string, unknown[]>)[t] = valides;
    }
  }
  if (problemes.length > 0) lever(problemes);

  for (const t of TABLES_SAUVEGARDEES) {
    const cles = (tables[t] as unknown as Record<string, unknown>[]).map((e) => e[CLES[t]]).filter((c) => c !== undefined);
    if (new Set(cles).size !== cles.length) {
      problemes.push({ chemin: t, message: `${LIBELLES_TABLES[t]} : identifiants en double, fichier incohérent.` });
    }
  }
  if (problemes.length > 0) lever(problemes);

  return { meta, tables, piecesRetypees };
}

async function lireZip(octets: Uint8Array<ArrayBuffer>): Promise<SauvegardeValidee> {
  const { default: JSZip } = await import('jszip');
  const corrompu = () => new ErreurValidation('Archive ZIP illisible ou corrompue.');
  let zip: Awaited<ReturnType<typeof JSZip.loadAsync>>;
  try {
    zip = await JSZip.loadAsync(octets);
  } catch {
    throw corrompu();
  }
  const entree = zip.file(FICHIER_DONNEES_ZIP);
  if (!entree) throw new ErreurValidation(`Archive ZIP invalide : le fichier ${FICHIER_DONNEES_ZIP} est absent.`);
  let texte: Uint8Array;
  try {
    texte = await entree.async('uint8array');
  } catch {
    throw corrompu();
  }
  return validerSauvegarde(analyserJson(texte), async (chemin) => {
    const fichier = zip.file(chemin);
    if (!fichier) return null;
    try {
      return (await fichier.async('uint8array')) as Uint8Array<ArrayBuffer>;
    } catch {
      throw corrompu();
    }
  });
}

/**
 * Lit un fichier choisi par l'utilisateur. Un fichier chiffré est renvoyé tel quel (il faut
 * demander le mot de passe puis appeler `dechiffrerFichierSauvegarde`).
 */
export async function lireFichierSauvegarde(fichier: Blob): Promise<FichierSauvegarde> {
  // Refus AVANT toute lecture : un fichier énorme saturerait la mémoire de l'appareil.
  if (fichier.size > TAILLE_MAX_SAUVEGARDE_OCTETS) {
    const mo = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(fichier.size / (1024 * 1024));
    throw new ErreurValidation(
      `Fichier trop volumineux (${mo}\u00a0Mo) : une sauvegarde Compta-Transfert fait au plus 200\u00a0Mo. Vérifiez que vous avez choisi le bon fichier.`,
    );
  }
  const octets = new Uint8Array(await fichier.arrayBuffer());
  const empreinteFichier = await empreinteSha256(octets);
  if (estZip(octets)) return { chiffre: false, sauvegarde: { ...(await lireZip(octets)), empreinteFichier } };
  const brut = analyserJson(octets);
  if (estEnveloppeChiffree(brut)) return { chiffre: true, enveloppe: lireEnveloppe(brut), empreinteFichier };
  return { chiffre: false, sauvegarde: { ...(await validerSauvegarde(brut)), empreinteFichier } };
}

/**
 * Déchiffre puis valide une sauvegarde chiffrée. Lève `ErreurDechiffrement` si le mot de passe est
 * faux. `empreinteFichier` : SHA-256 du fichier chiffré (fourni par `lireFichierSauvegarde`).
 */
export async function dechiffrerFichierSauvegarde(
  enveloppe: EnveloppeChiffree,
  motDePasse: string,
  empreinteFichier?: string,
): Promise<SauvegardeValidee> {
  const octets = await dechiffrer(enveloppe, motDePasse);
  if (enveloppe.contenu === 'zip') {
    if (!estZip(octets)) throw new ErreurValidation('Contenu déchiffré invalide : archive ZIP attendue.');
    return { ...(await lireZip(octets)), empreinteFichier };
  }
  return { ...(await validerSauvegarde(analyserJson(octets))), empreinteFichier };
}
