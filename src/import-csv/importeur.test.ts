// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { db, viderBase } from '@/donnees/db';
import { ErreurEtatInvalide, ErreurJourneeCloturee } from '@/donnees/erreurs';
import { cloturerJournee } from '@/donnees/journees';
import { listerOperations, listerOperationsValidees } from '@/donnees/operations';
import { calculerBalances } from '@/domaine/calculs/balances';
import { lireParametres } from '@/donnees/parametres';
import { analyserFichier, annulerImport, apercuValidationImport, importerEnBrouillon, validerImport, type FichierSource } from './importeur';
import { lireOctets } from './lecture/lecture';
import { PROFILS_PREDEFINIS } from './profils/registre';
import type { ConfigurationImport } from './types';

const generique = PROFILS_PREDEFINIS[0]!;
const maintenant = new Date('2026-12-01T12:00:00Z');

const CSV = [
  'Date;Heure;Opérateur;Type;Montant;Frais;MTCN;Client',
  '29/11/2026;10:00;WU;Envoi;150,00;5,00;1000000001;Client A',
  '29/11/2026;11:00;RIA;Réception;80,00;;R-2;Client B',
  '30/11/2026;09:30;MG;Envoi;45,50;2,00;M-3;Client C',
  '30/11/2026;09:45;MG;Envoi;abc;;M-4;Client D',
].join('\r\n');

function fichier(texte = CSV, nom = 'releve.csv'): FichierSource {
  const octets = new TextEncoder().encode(texte);
  return { nom, tailleOctets: octets.byteLength, octets };
}

async function analyser(source = fichier(), configuration: ConfigurationImport = generique) {
  return analyserFichier(source, configuration, { maintenant });
}

beforeEach(async () => {
  await viderBase();
});

describe('lireOctets', () => {
  it('décode, détecte le séparateur et découpe le tableau', async () => {
    const lecture = await lireOctets(fichier().octets, generique);
    expect(lecture.decodage.encodage).toBe('utf-8');
    expect(lecture.separateur.separateur).toBe(';');
    expect(lecture.tableau.entetes[2]).toBe('Opérateur');
    expect(lecture.tableau.lignes).toHaveLength(4);
  });
});

describe('importeur — de bout en bout', () => {
  it('analyse, importe en brouillon, puis valide définitivement', async () => {
    const resultat = await analyser();
    expect(resultat.empreinte).toMatch(/^[0-9a-f]{64}$/);
    expect(resultat.lotsExistants).toEqual([]);
    expect(resultat.analyse.resume).toMatchObject({ total: 4, aImporter: 3, erreurs: 1 });

    const { lot, operations } = await importerEnBrouillon({ fichier: fichier(), empreinte: resultat.empreinte, profilId: generique.id, analyse: resultat.analyse });
    expect(lot).toMatchObject({ statut: 'brouillon', nomFichier: 'releve.csv', profilId: generique.id, rapport: { total: 4, importees: 3, erreurs: 1 } });
    expect(operations.map((o) => [o.operateur, o.type, o.montantCentimes, o.statut, o.ligneImport])).toEqual([
      ['WU', 'ENVOI', 15_000, 'brouillon', 2],
      ['RIA', 'RECEPTION', 8_000, 'brouillon', 3],
      ['MG', 'ENVOI', 4_550, 'brouillon', 4],
    ]);
    expect(operations[0]).toMatchObject({ fraisCentimes: 500, mtcn: '1000000001', client: 'Client A', importId: lot.id });

    const validation = await validerImport(lot.id);
    expect(validation).toMatchObject({ lot: { statut: 'valide' }, nombreOperations: 3 });
    const page = await listerOperations({ importId: lot.id });
    expect(page.elements.every((o) => o.statut === 'validee')).toBe(true);
  });

  it('annule complètement un lot avec un motif tracé dans l’audit', async () => {
    const r = await analyser();
    const { lot } = await importerEnBrouillon({ fichier: fichier(), empreinte: r.empreinte, profilId: null, analyse: r.analyse });
    const annulation = await annulerImport(lot.id, 'Mauvais fichier');
    expect(annulation).toMatchObject({ lot: { statut: 'annule' }, nombreOperations: 3 });
    expect((await listerOperations({ importId: lot.id })).total).toBe(0);
    expect((await listerOperations({ importId: lot.id, supprimees: 'seulement' })).total).toBe(3);
    const audit = await db.audit.where('action').equals('annulation_import').toArray();
    expect(audit[0]?.resume).toMatch(/motif : Mauvais fichier/);
  });

  it('repère un fichier déjà importé et exige une confirmation pour le réimporter', async () => {
    const premier = await analyser();
    await importerEnBrouillon({ fichier: fichier(), empreinte: premier.empreinte, profilId: null, analyse: premier.analyse });

    const second = await analyser();
    expect(second.lotsExistants).toHaveLength(1);
    expect(second.analyse.resume).toMatchObject({ aImporter: 0, doublons: 3 });

    const forcees = await analyserFichier(fichier(), generique, { maintenant, forcerLignes: new Set([2]) });
    await expect(importerEnBrouillon({ fichier: fichier(), empreinte: forcees.empreinte, profilId: null, analyse: forcees.analyse })).rejects.toThrow(
      /déjà été importé/,
    );
    const { operations } = await importerEnBrouillon({
      fichier: fichier(),
      empreinte: forcees.empreinte,
      profilId: null,
      analyse: forcees.analyse,
      autoriserReimport: true,
    });
    expect(operations).toHaveLength(1);
  });

  it('un lot annulé n’empêche pas de réimporter le même fichier', async () => {
    const premier = await analyser();
    const { lot } = await importerEnBrouillon({ fichier: fichier(), empreinte: premier.empreinte, profilId: null, analyse: premier.analyse });
    await annulerImport(lot.id, 'Erreur de profil');
    const second = await analyser();
    expect(second.analyse.resume.aImporter).toBe(3);
    await expect(importerEnBrouillon({ fichier: fichier(), empreinte: second.empreinte, profilId: null, analyse: second.analyse })).resolves.toBeDefined();
  });

  it('met en erreur les lignes d’une journée clôturée', async () => {
    await cloturerJournee('2026-11-29');
    const r = await analyser();
    expect(r.analyse.lignes.map((l) => l.statut)).toEqual(['erreur', 'erreur', 'ok', 'erreur']);
    expect(r.analyse.lignes[0]?.problemes[0]?.message).toBe('La journée du 29/11/2026 est clôturée.');
  });

  it('refuse l’import si une journée a été clôturée entre l’analyse et l’import (rien n’est écrit)', async () => {
    const r = await analyser();
    await cloturerJournee('2026-11-30');
    await expect(importerEnBrouillon({ fichier: fichier(), empreinte: r.empreinte, profilId: null, analyse: r.analyse })).rejects.toBeInstanceOf(ErreurJourneeCloturee);
    expect(await db.importLots.count()).toBe(0);
  });

  it('refuse un import sans aucune ligne à importer', async () => {
    const r = await analyser(fichier('Date;Montant\n01/01/2026;abc'));
    await expect(importerEnBrouillon({ fichier: fichier(), empreinte: r.empreinte, profilId: null, analyse: r.analyse })).rejects.toBeInstanceOf(ErreurEtatInvalide);
  });

  it('refuse d’importer un fichier au guillemet non refermé, même si des lignes semblent prêtes (revue #2)', async () => {
    const texte = 'Date;Heure;Opérateur;Type;Montant;Client\n29/11/2026;10:00;WU;Envoi;100,00;Martin\n29/11/2026;11:00;WU;Envoi;200,00;"Dupont\n29/11/2026;12:00;WU;Envoi;300,00;Durand\n';
    const r = await analyser(fichier(texte));
    expect(r.analyse.resume.aImporter).toBe(1);
    expect(r.analyse.problemesGeneraux[0]).toMatch(/^Guillemet non refermé à la ligne 3 du fichier/);
    await expect(importerEnBrouillon({ fichier: fichier(texte), empreinte: r.empreinte, profilId: null, analyse: r.analyse })).rejects.toThrow(/Guillemet non refermé/);
    expect(await db.importLots.count()).toBe(0);
  });

  describe('réimport d’un fichier corrigé (revue #1)', () => {
    const entete = 'Date;Heure;Opérateur;Type;Montant\n';
    const v1 = `${entete}29/11/2026;10:00;WU;Envoi;100,00\n29/11/2026;10:30;WU;Envoi;200,00\n29/11/2026;11:00;WU;Envoi;abc\n`;

    async function importerEtValider(texte: string, nom: string) {
      const r = await analyser(fichier(texte, nom));
      const { lot } = await importerEnBrouillon({ fichier: fichier(texte, nom), empreinte: r.empreinte, profilId: generique.id, analyse: r.analyse });
      return { analyse: r.analyse, validation: await validerImport(lot.id) };
    }

    async function balanceWu() {
      const ops = await listerOperationsValidees();
      return calculerBalances(ops, [], await lireParametres()).parOperateurCentimes.WU;
    }

    it('les lignes déjà validées et strictement identiques sont des doublons certains : elles ne sont pas recomptées', async () => {
      await importerEtValider(v1, 'v1.csv');
      const v2 = `${entete}29/11/2026;10:00;WU;Envoi;100,00\n29/11/2026;10:30;WU;Envoi;200,00\n29/11/2026;11:00;WU;Envoi;300,00\n`;
      const { analyse, validation } = await importerEtValider(v2, 'v2.csv');
      expect(analyse.lignes.map((l) => l.statut)).toEqual(['doublon', 'doublon', 'ok']);
      expect(validation.nombreOperations).toBe(1);
      expect(await listerOperationsValidees()).toHaveLength(3);
      expect(await balanceWu()).toBe(60_000);
    });

    it('un doublon probable (heure corrigée) est importé marqué et reste en brouillon à la validation du lot', async () => {
      await importerEtValider(v1, 'v1.csv');
      const v2 = `${entete}29/11/2026;10:00;WU;Envoi;100,00\n29/11/2026;10:34;WU;Envoi;200,00\n29/11/2026;11:00;WU;Envoi;300,00\n`;
      const { analyse, validation } = await importerEtValider(v2, 'v2.csv');
      expect(analyse.lignes.map((l) => l.statut)).toEqual(['doublon', 'avertissement', 'ok']);
      expect(validation.nombreOperations).toBe(1);
      expect(validation.enBrouillon).toHaveLength(1);
      expect(validation.enBrouillon[0]?.operation).toMatchObject({ statut: 'brouillon', montantCentimes: 20_000 });
      expect(validation.enBrouillon[0]?.operation.doublonPotentielDe).toBe(validation.enBrouillon[0]?.doublons[0]?.id);
      expect(await balanceWu()).toBe(60_000);
    });

    it('un doublon certain forcé est importé marqué : il n’est validé que nommément', async () => {
      await importerEtValider(v1, 'v1.csv');
      const v2 = `${entete}29/11/2026;10:00;WU;Envoi;100,00\n`;
      const r = await analyserFichier(fichier(v2, 'v2.csv'), generique, { maintenant, forcerLignes: new Set([2]) });
      const { lot, operations } = await importerEnBrouillon({ fichier: fichier(v2, 'v2.csv'), empreinte: r.empreinte, profilId: null, analyse: r.analyse });
      expect(operations[0]?.doublonPotentielDe).toBe(r.analyse.lignes[0]?.doublon?.operations[0]?.id);
      const apercu = await apercuValidationImport(lot.id);
      expect(apercu.enAttente).toHaveLength(1);
      const validation = await validerImport(lot.id, { validerAussi: { [operations[0]!.id]: apercu.enAttente[0]!.doublons.map((d) => d.id) } });
      expect(validation.nombreOperations).toBe(1);
    });
  });

  it('un doublon probable avec une opération en base est importé en brouillon', async () => {
    const premier = await analyser(fichier('Date;Heure;Opérateur;Type;Montant\n29/11/2026;10:00;WU;Envoi;150,00'));
    await importerEnBrouillon({ fichier: fichier(), empreinte: premier.empreinte, profilId: null, analyse: premier.analyse });
    const second = await analyser(fichier('Date;Heure;Opérateur;Type;Montant\n29/11/2026;10:05;WU;Envoi;150,00', 'autre.csv'));
    expect(second.analyse.lignes[0]).toMatchObject({ statut: 'avertissement', aImporter: true, doublon: { niveau: 'probable', source: 'base' } });
  });
});
