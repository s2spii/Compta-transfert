// @vitest-environment node
/// <reference types="node" />
/**
 * Tests de non-régression : chaque fichier de `docs/samples/` est importé (sans écriture) avec son
 * profil, et le rapport obtenu est comparé au rapport attendu.
 *
 * AJOUTER UN FORMAT : déposer l'échantillon anonymisé dans `docs/samples/`, puis ajouter ici un cas
 * (`CAS`) avec le profil utilisé et le rapport attendu. Le dernier test échoue tant qu'un fichier
 * de `docs/samples/` n'a pas de cas. Voir `docs/IMPORT_CSV.md`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { viderBase } from '@/donnees/db';
import { calculerBalances } from '@/domaine/calculs/balances';
import { listerOperationsValidees } from '@/donnees/operations';
import { lireParametres } from '@/donnees/parametres';
import { analyserFichier, importerEnBrouillon, validerImport, type FichierSource } from './importeur';
import type { StatutLigneAnalyse } from './analyse';
import type { EncodageReel } from './lecture/encodage';
import type { Separateur } from './lecture/separateur';
import { configurationDepuisProfil, PROFILS_PREDEFINIS } from './profils/registre';
import type { ConfigurationImport } from './types';

const DOSSIER = fileURLToPath(new URL('../../docs/samples/', import.meta.url));
const maintenant = new Date('2026-12-01T12:00:00Z');

function predefini(id: string): ConfigurationImport {
  const profil = PROFILS_PREDEFINIS.find((p) => p.id === id);
  if (!profil) throw new Error(`Profil prédéfini introuvable : ${id}`);
  return configurationDepuisProfil(profil);
}

function lire(nom: string): FichierSource {
  const octets = new Uint8Array(readFileSync(`${DOSSIER}${nom}`));
  return { nom, tailleOctets: octets.byteLength, octets };
}

interface Cas {
  description: string;
  configuration: ConfigurationImport;
  encodage: EncodageReel;
  separateur: Separateur;
  statuts: [number, StatutLigneAnalyse][];
  rapport: { total: number; importees: number; ignorees: number; erreurs: number; doublons: number };
  /** Vérifications propres au fichier. */
  verifier?: (resultat: Awaited<ReturnType<typeof analyserFichier>>) => void;
}

const CAS: Record<string, Cas> = {
  'exemple-utf8-pointvirgule.csv': {
    description: 'UTF-8, point-virgule, virgule décimale, date et heure séparées, une erreur et un doublon',
    configuration: predefini('predefini-generique-fr'),
    encodage: 'utf-8',
    separateur: ';',
    statuts: [
      [2, 'ok'],
      [3, 'ok'],
      [4, 'ok'],
      [6, 'ok'],
      [7, 'erreur'],
      [8, 'doublon'],
    ],
    rapport: { total: 6, importees: 4, ignorees: 0, erreurs: 1, doublons: 1 },
    verifier: ({ lecture, analyse }) => {
      expect(lecture.tableau.lignesVidesIgnorees).toBe(1);
      const [l2, l3, l4, l6] = analyse.lignes;
      expect(l2?.saisie).toMatchObject({ operateur: 'WU', type: 'ENVOI', montantCentimes: 15_000, fraisCentimes: 490, mtcn: '1000000001' });
      expect(l2?.saisie?.dateHeure).toBe(new Date(2026, 10, 25, 9, 12).toISOString());
      expect(l3?.saisie).toMatchObject({ operateur: 'RIA', type: 'RECEPTION', montantCentimes: 8_050 });
      expect(l4?.saisie).toMatchObject({ operateur: 'MG', montantCentimes: 125_000, commentaire: 'Montant élevé confirmé' });
      expect(l6?.saisie).toMatchObject({ type: 'RECEPTION', montantCentimes: 20_000 });
      expect(analyse.rapport.lignes[4]?.messages).toEqual(['Montant invalide : « douze »']);
      expect(analyse.rapport.lignes[5]?.messages[0]).toBe('Doublon certain : même MTCN que la ligne 2 du fichier.');
    },
  },
  'exemple-utf8-bom-virgule.csv': {
    description: 'UTF-8 avec BOM, virgule, point décimal, guillemets (gabarit Western Union)',
    configuration: predefini('predefini-western-union'),
    encodage: 'utf-8',
    separateur: ',',
    statuts: [
      [2, 'ok'],
      [3, 'ok'],
      [4, 'ok'],
      [5, 'avertissement'],
    ],
    rapport: { total: 4, importees: 4, ignorees: 0, erreurs: 0, doublons: 0 },
    verifier: ({ lecture, analyse }) => {
      expect(lecture.decodage.bom).toBe(true);
      expect(lecture.tableau.entetes[0]).toBe('Date');
      expect(analyse.lignes.map((l) => l.saisie?.montantCentimes)).toEqual([30_000, 12_000, 150_000, 4_500]);
      expect(analyse.lignes[1]?.saisie).toMatchObject({ type: 'RECEPTION', client: 'Client, Exemple B' });
      expect(analyse.lignes[3]?.problemes[0]?.message).toMatch(/^Devise USD/);
    },
  },
  'exemple-windows1252-accents.csv': {
    description: 'Windows-1252 avec accents et symbole €, mapping suggéré automatiquement, montant négatif en erreur',
    configuration: { ...predefini('predefini-generique-fr'), mapping: {} },
    encodage: 'windows-1252',
    separateur: ';',
    statuts: [
      [2, 'ok'],
      [3, 'ok'],
      [4, 'erreur'],
    ],
    rapport: { total: 3, importees: 2, ignorees: 0, erreurs: 1, doublons: 0 },
    verifier: ({ lecture, mapping, analyse }) => {
      expect(lecture.tableau.entetes).toContain('Bénéficiaire / Expéditeur');
      expect(mapping.indices).toEqual({ date: 0, heure: 1, operateur: 2, type: 3, montant: 4, frais: 5, reference: 6, client: 7 });
      expect(analyse.lignes[0]?.saisie).toMatchObject({ operateur: 'WU', montantCentimes: 9_500, fraisCentimes: 390, reference: 'WU-ÉTÉ-01', client: 'Hélène Exemple' });
      expect(analyse.lignes[1]?.saisie).toMatchObject({ operateur: 'MG', type: 'RECEPTION' });
      expect(analyse.lignes[2]?.problemes[0]?.correction?.modifications).toEqual({ montantCentimes: 4_000 });
    },
  },
  'exemple-tabulation-date-heure.csv': {
    description: 'Tabulation, date et heure dans une colonne, ligne de total, doublon probable (gabarit RIA)',
    configuration: predefini('predefini-ria'),
    encodage: 'utf-8',
    separateur: '\t',
    statuts: [
      [2, 'ok'],
      [3, 'ok'],
      [4, 'avertissement'],
      [5, 'ignoree'],
    ],
    rapport: { total: 4, importees: 3, ignorees: 1, erreurs: 0, doublons: 0 },
    verifier: ({ analyse }) => {
      expect(analyse.lignes[0]?.saisie).toMatchObject({ operateur: 'RIA', reference: 'ORD-1001', mtcn: '5001', montantCentimes: 25_000, fraisCentimes: 700 });
      expect(analyse.lignes[0]?.saisie?.dateHeure).toBe(new Date(2026, 10, 29, 9, 15).toISOString());
      expect(analyse.lignes[1]?.saisie?.type).toBe('RECEPTION');
      expect(analyse.lignes[2]?.doublon).toMatchObject({ niveau: 'probable', source: 'fichier', lignes: [2] });
      expect(analyse.resume.doublonsProbables).toBe(1);
    },
  },
  'exemple-reimport-corrige-v1.csv': {
    description: 'Relevé tenu à la main sans MTCN, une ligne illisible (première version, voir le test de réimport)',
    configuration: predefini('predefini-generique-fr'),
    encodage: 'utf-8',
    separateur: ';',
    statuts: [
      [2, 'ok'],
      [3, 'ok'],
      [4, 'erreur'],
      [5, 'ok'],
    ],
    rapport: { total: 4, importees: 3, ignorees: 0, erreurs: 1, doublons: 0 },
  },
  'exemple-reimport-corrige-v2.csv': {
    description: 'Même relevé corrigé : montant rectifié, heure modifiée, ligne ajoutée (seul, sans la v1 en base)',
    configuration: predefini('predefini-generique-fr'),
    encodage: 'utf-8',
    separateur: ';',
    statuts: [
      [2, 'ok'],
      [3, 'ok'],
      [4, 'ok'],
      [5, 'ok'],
      [6, 'ok'],
    ],
    rapport: { total: 5, importees: 5, ignorees: 0, erreurs: 0, doublons: 0 },
  },
  'exemple-montants-signes.csv': {
    description: 'Barre verticale, lignes de titre à ignorer, montants signés (gabarit MoneyGram)',
    configuration: { ...predefini('predefini-moneygram'), lignesAIgnorer: 2 },
    encodage: 'utf-8',
    separateur: '|',
    statuts: [
      [4, 'ok'],
      [5, 'ok'],
      [6, 'ok'],
      [7, 'avertissement'],
    ],
    rapport: { total: 4, importees: 4, ignorees: 0, erreurs: 0, doublons: 0 },
    verifier: ({ lecture, analyse }) => {
      expect(lecture.tableau.numeroEntete).toBe(3);
      expect(analyse.lignes.map((l) => [l.saisie?.type, l.saisie?.montantCentimes])).toEqual([
        ['ENVOI', 20_000],
        ['RECEPTION', 15_000],
        ['RECEPTION', 9_000],
        ['RECEPTION', 350_000],
      ]);
      expect(analyse.lignes[3]?.problemes[0]?.code).toBe('montant_inhabituel');
    },
  },
};

beforeEach(async () => {
  await viderBase();
});

describe('non-régression des échantillons de docs/samples', () => {
  for (const [nom, cas] of Object.entries(CAS)) {
    it(`${nom} — ${cas.description}`, async () => {
      const resultat = await analyserFichier(lire(nom), cas.configuration, { maintenant });
      expect(resultat.lecture.decodage.encodage).toBe(cas.encodage);
      expect(resultat.lecture.separateur.separateur).toBe(cas.separateur);
      expect(resultat.analyse.problemesGeneraux).toEqual([]);
      expect(resultat.analyse.lignes.map((l) => [l.numero, l.statut])).toEqual(cas.statuts);
      expect(resultat.analyse.rapport).toMatchObject(cas.rapport);
      cas.verifier?.(resultat);
    });
  }

  it('réimport du relevé corrigé (v1 validée puis v2) : rien n’est compté deux fois (revue #1)', async () => {
    const importerEtValider = async (nom: string) => {
      const source = lire(nom);
      const r = await analyserFichier(source, predefini('predefini-generique-fr'), { maintenant });
      const { lot } = await importerEnBrouillon({ fichier: source, empreinte: r.empreinte, profilId: 'predefini-generique-fr', analyse: r.analyse });
      return { analyse: r.analyse, validation: await validerImport(lot.id) };
    };
    const v1 = await importerEtValider('exemple-reimport-corrige-v1.csv');
    expect(v1.validation.nombreOperations).toBe(3);

    const v2 = await importerEtValider('exemple-reimport-corrige-v2.csv');
    // Lignes 2 et 3 identiques à la v1 : doublons certains, ignorés. Ligne 5 (heure corrigée) : doublon probable.
    expect(v2.analyse.lignes.map((l) => [l.numero, l.statut])).toEqual([
      [2, 'doublon'],
      [3, 'doublon'],
      [4, 'ok'],
      [5, 'avertissement'],
      [6, 'ok'],
    ]);
    expect(v2.analyse.rapport).toMatchObject({ total: 5, importees: 3, doublons: 2 });
    // À la validation du lot, le doublon probable reste en brouillon, nommé.
    expect(v2.validation.nombreOperations).toBe(2);
    expect(v2.validation.enBrouillon.map((e) => e.operation.ligneImport)).toEqual([5]);

    const balances = calculerBalances(await listerOperationsValidees(), [], await lireParametres()).parOperateurCentimes;
    expect(balances).toEqual({ WU: 15_000 - 6_000 + 4_500, RIA: -8_000, MG: 1_200 });
  });

  it('chaque fichier de docs/samples a son cas de test', () => {
    const fichiers = readdirSync(DOSSIER).filter((f) => /\.(csv|txt|tsv)$/i.test(f));
    expect(fichiers.sort()).toEqual(Object.keys(CAS).sort());
  });
});
