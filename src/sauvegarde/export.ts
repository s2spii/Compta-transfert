/**
 * Export d'une sauvegarde complète : JSON (pièces jointes en base64) ou ZIP (`donnees.json` +
 * `pieces-jointes/…`), éventuellement chiffrée (AES-GCM, mot de passe).
 *
 * Exception documentée (ARCHITECTURE §2) : la sauvegarde lit toutes les tables via `db`.
 * Le hachage du PIN n'est jamais exporté : le verrouillage est propre à chaque appareil.
 */
import { db } from '@/donnees/db';
import { lireParametres, mettreAJourParametres } from '@/donnees/parametres';
import type { Parametres, PieceJointe } from '@/domaine/types';
import { pluriel } from '@/domaine/texte';
import { nomFichierExport, telechargerBlob } from '@/export/telechargement';
import { versBase64 } from '@/securite/base64';
import { chiffrer } from '@/securite/chiffrement';
import {
  compterTables,
  DOSSIER_PIECES_ZIP,
  FICHIER_DONNEES_ZIP,
  FORMAT_SAUVEGARDE,
  VERSION_FORMAT_SAUVEGARDE,
  type DocumentSauvegarde,
  type DonneesTables,
  type MetaSauvegarde,
  type ModePiecesJointes,
  type PieceJointeSerialisee,
} from './format';
import { VERSION_APP } from './version';

export type FormatSauvegarde = 'json' | 'zip';

/**
 * Lit toutes les tables sauvegardées dans UNE transaction en lecture (instantané cohérent).
 * `piecesJointes: false` évite de charger les Blobs (instantanés locaux).
 */
export async function lireDonneesBase(options: { piecesJointes?: boolean } = {}): Promise<DonneesTables> {
  const avecPieces = options.piecesJointes ?? true;
  const tables = [db.operations, db.depots, db.journees, db.importLots, db.profilsImport, db.audit, db.outbox, db.parametres];
  return db.transaction('r', avecPieces ? [...tables, db.piecesJointes] : tables, async () => {
    const [operations, depots, journees, importLots, profilsImport, audit, outbox, parametres, piecesJointes] = await Promise.all([
      db.operations.toArray(),
      db.depots.toArray(),
      db.journees.toArray(),
      db.importLots.toArray(),
      db.profilsImport.toArray(),
      db.audit.toArray(),
      db.outbox.toArray(),
      db.parametres.toArray(),
      avecPieces ? db.piecesJointes.toArray() : Promise.resolve([] as PieceJointe[]),
    ]);
    return { operations, depots, piecesJointes, journees, importLots, profilsImport, audit, outbox, parametres };
  });
}

/** Paramètres sans aucun secret ni état de verrouillage propre à l'appareil. */
export function parametresExportables(p: Parametres): Parametres {
  return { ...p, verrouillage: { ...p.verrouillage, actif: false, pin: null, tentativesEchouees: 0, bloqueJusquA: null } };
}

/** Nom de fichier sûr dans une archive (pas de séparateur de chemin ni de caractère de contrôle). */
export function nomFichierSur(nom: string): string {
  // eslint-disable-next-line no-control-regex
  const propre = nom.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '_').slice(0, 100);
  return propre || 'fichier';
}

export function cheminPieceZip(piece: Pick<PieceJointe, 'id' | 'nom'>): string {
  return `${DOSSIER_PIECES_ZIP}${piece.id}-${nomFichierSur(piece.nom)}`;
}

/**
 * Construit le document de sauvegarde. Pour le mode `fichiers`, renvoie aussi les Blobs à
 * placer dans l'archive (chemin → Blob).
 */
export async function construireDocument(
  donnees: DonneesTables,
  mode: ModePiecesJointes,
  maintenant: Date = new Date(),
): Promise<{ document: DocumentSauvegarde; fichiers: Map<string, Blob> }> {
  const fichiers = new Map<string, Blob>();
  const pieces: PieceJointeSerialisee[] = [];
  if (mode !== 'exclues') {
    for (const { contenu, ...meta } of donnees.piecesJointes) {
      if (mode === 'integrees') {
        pieces.push({ ...meta, contenuBase64: versBase64(new Uint8Array(await contenu.arrayBuffer())) });
      } else {
        const chemin = cheminPieceZip(meta);
        fichiers.set(chemin, contenu);
        pieces.push({ ...meta, fichier: chemin });
      }
    }
  }
  const parametres = donnees.parametres.map(parametresExportables);
  const tables = { ...donnees, parametres, piecesJointes: pieces };
  const poste = parametres[0]?.nomPoste ?? (await lireParametres()).nomPoste;
  const meta: MetaSauvegarde = {
    format: FORMAT_SAUVEGARDE,
    versionFormat: VERSION_FORMAT_SAUVEGARDE,
    versionSchema: db.verno,
    versionApp: VERSION_APP,
    creeLe: maintenant.toISOString(),
    poste,
    piecesJointes: mode,
    compteurs: compterTables(tables),
  };
  return { document: { meta, tables }, fichiers };
}

export interface OptionsFichierSauvegarde {
  format: FormatSauvegarde;
  /** Si fourni, le fichier est chiffré (AES-GCM 256, PBKDF2-SHA-256 310 000 itérations). */
  motDePasse?: string | undefined;
  maintenant?: Date;
}

export interface FichierSauvegardeGenere {
  blob: Blob;
  nomFichier: string;
  meta: MetaSauvegarde;
}

async function genererZip(document: DocumentSauvegarde, fichiers: Map<string, Blob>): Promise<Uint8Array<ArrayBuffer>> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  zip.file(FICHIER_DONNEES_ZIP, JSON.stringify(document), { compression: 'DEFLATE', compressionOptions: { level: 6 } });
  for (const [chemin, blob] of fichiers) {
    // Images et PDF sont déjà compressés : stockés tels quels.
    zip.file(chemin, new Uint8Array(await blob.arrayBuffer()), { compression: 'STORE' });
  }
  return (await zip.generateAsync({ type: 'uint8array' })) as Uint8Array<ArrayBuffer>;
}

/** Génère le fichier de sauvegarde (sans le télécharger ni rien écrire en base). */
export async function genererFichierSauvegarde(options: OptionsFichierSauvegarde): Promise<FichierSauvegardeGenere> {
  const maintenant = options.maintenant ?? new Date();
  const donnees = await lireDonneesBase();
  const { document, fichiers } = await construireDocument(donnees, options.format === 'zip' ? 'fichiers' : 'integrees', maintenant);
  const octets =
    options.format === 'zip' ? await genererZip(document, fichiers) : new TextEncoder().encode(JSON.stringify(document));

  if (options.motDePasse !== undefined && options.motDePasse !== '') {
    const enveloppe = await chiffrer(octets, options.motDePasse, options.format);
    return {
      blob: new Blob([JSON.stringify(enveloppe)], { type: 'application/json' }),
      nomFichier: nomFichierExport('Sauvegarde chiffrée', 'json', maintenant),
      meta: document.meta,
    };
  }
  return {
    blob: new Blob([octets], { type: options.format === 'zip' ? 'application/zip' : 'application/json' }),
    nomFichier: nomFichierExport('Sauvegarde', options.format, maintenant),
    meta: document.meta,
  };
}

/** Résumé lisible des compteurs : « 352 opérations, 41 dépôts, 3 pièces jointes ». */
export function resumeCompteurs(compteurs: MetaSauvegarde['compteurs']): string {
  return [
    pluriel(compteurs.operations, 'opération'),
    pluriel(compteurs.depots, 'dépôt'),
    pluriel(compteurs.piecesJointes, 'pièce jointe', 'pièces jointes'),
  ].join(', ');
}

/** Mémorise la date de la dernière sauvegarde externe (alerte « sauvegarde ancienne ») et la trace. */
export async function enregistrerSauvegardeEffectuee(meta: MetaSauvegarde, details: { format: FormatSauvegarde; chiffre: boolean }): Promise<void> {
  await mettreAJourParametres(
    { derniereSauvegardeLe: meta.creeLe },
    {
      action: 'sauvegarde',
      resume: `Sauvegarde ${details.format.toUpperCase()}${details.chiffre ? ' chiffrée' : ''} exportée : ${resumeCompteurs(meta.compteurs)}`,
    },
  );
}

/** Génère, télécharge et trace une sauvegarde. */
export async function exporterSauvegarde(options: OptionsFichierSauvegarde): Promise<FichierSauvegardeGenere> {
  const fichier = await genererFichierSauvegarde(options);
  telechargerBlob(fichier.blob, fichier.nomFichier);
  await enregistrerSauvegardeEffectuee(fichier.meta, { format: options.format, chiffre: Boolean(options.motDePasse) });
  return fichier;
}
