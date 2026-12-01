/**
 * Étape 1 du pipeline (D-09) : octets du fichier → texte.
 *
 * Ordre de détection (`auto`) :
 * 1. BOM (UTF-8, UTF-16 LE/BE) : certitude ;
 * 2. UTF-16 LE/BE sans BOM, reconnu à la forte proportion d'octets nuls en position paire/impaire ;
 * 3. UTF-8 strict (`fatal: true`) : s'il réussit, c'est presque certainement de l'UTF-8 ;
 * 4. repli windows-1252 (sur-ensemble d'ISO-8859-1 utilisé par Excel « CSV » sous Windows).
 *
 * Un encodage forcé (`utf-8`, `windows-1252`, `iso-8859-1`, `utf-16le`) court-circuite la détection ;
 * les caractères illisibles (U+FFFD) sont alors comptés pour alerter l'utilisateur.
 */
import type { EncodageImport } from '@/domaine/types';

/** Encodage effectivement utilisé (UTF-16 BE n'est accessible que par son BOM ou la détection). */
export type EncodageReel = Exclude<EncodageImport, 'auto'> | 'utf-16be';

export type ConfianceDetection = 'haute' | 'moyenne' | 'basse';

export interface ResultatDecodage {
  texte: string;
  encodage: EncodageReel;
  confiance: ConfianceDetection;
  /** `bom` : marque d'ordre des octets ; `detection` : heuristique ; `force` : choix de l'utilisateur. */
  source: 'bom' | 'detection' | 'force';
  bom: boolean;
  /** Nombre de caractères de remplacement « \ufffd » : signe d'un mauvais encodage. */
  caracteresIllisibles: number;
}

export const LIBELLES_ENCODAGE: Readonly<Record<EncodageReel, string>> = {
  'utf-8': 'UTF-8',
  'windows-1252': 'Windows-1252 (Excel)',
  'iso-8859-1': 'ISO-8859-1 (Latin-1)',
  'utf-16le': 'UTF-16 LE',
  'utf-16be': 'UTF-16 BE',
};

interface Bom {
  encodage: EncodageReel;
  longueur: number;
}

function lireBom(o: Uint8Array): Bom | null {
  if (o.length >= 3 && o[0] === 0xef && o[1] === 0xbb && o[2] === 0xbf) return { encodage: 'utf-8', longueur: 3 };
  if (o.length >= 2 && o[0] === 0xff && o[1] === 0xfe) return { encodage: 'utf-16le', longueur: 2 };
  if (o.length >= 2 && o[0] === 0xfe && o[1] === 0xff) return { encodage: 'utf-16be', longueur: 2 };
  return null;
}

/** UTF-16 sans BOM : plus d'un tiers d'octets nuls d'un côté, presque aucun de l'autre. */
function devinerUtf16(o: Uint8Array): EncodageReel | null {
  const echantillon = Math.min(o.length - (o.length % 2), 4096);
  if (echantillon < 4) return null;
  let nulsPairs = 0;
  let nulsImpairs = 0;
  for (let i = 0; i < echantillon; i += 2) {
    if (o[i] === 0) nulsPairs++;
    if (o[i + 1] === 0) nulsImpairs++;
  }
  const paires = echantillon / 2;
  if (nulsImpairs / paires > 0.35 && nulsPairs / paires < 0.05) return 'utf-16le';
  if (nulsPairs / paires > 0.35 && nulsImpairs / paires < 0.05) return 'utf-16be';
  return null;
}

function compterIllisibles(texte: string): number {
  let n = 0;
  for (const c of texte) if (c === '\ufffd') n++;
  return n;
}

function decoder(o: Uint8Array, encodage: EncodageReel): string {
  // Les navigateurs (norme WHATWG) traitent « iso-8859-1 » comme windows-1252 : sans incidence ici.
  return new TextDecoder(encodage, { ignoreBOM: true }).decode(o);
}

function resultat(texte: string, encodage: EncodageReel, confiance: ConfianceDetection, source: ResultatDecodage['source'], bom: boolean): ResultatDecodage {
  return { texte, encodage, confiance, source, bom, caracteresIllisibles: compterIllisibles(texte) };
}

/** Décode les octets d'un fichier, en détectant l'encodage (`auto`) ou en appliquant celui choisi. */
export function decoderOctets(donnees: Uint8Array | ArrayBuffer, choix: EncodageImport = 'auto'): ResultatDecodage {
  const o = donnees instanceof Uint8Array ? donnees : new Uint8Array(donnees);
  const bom = lireBom(o);

  if (choix !== 'auto') {
    // Un BOM n'est retiré que s'il correspond à l'encodage choisi.
    const retirer = bom !== null && bom.encodage === choix ? bom.longueur : 0;
    return resultat(decoder(o.subarray(retirer), choix), choix, 'haute', 'force', retirer > 0);
  }

  if (bom) return resultat(decoder(o.subarray(bom.longueur), bom.encodage), bom.encodage, 'haute', 'bom', true);

  const utf16 = devinerUtf16(o);
  if (utf16) return resultat(decoder(o, utf16), utf16, 'moyenne', 'detection', false);

  try {
    const texte = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(o);
    return resultat(texte, 'utf-8', 'haute', 'detection', false);
  } catch {
    return resultat(decoder(o, 'windows-1252'), 'windows-1252', 'moyenne', 'detection', false);
  }
}
