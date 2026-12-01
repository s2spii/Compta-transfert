// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { db, viderBase } from '@/donnees/db';
import { ErreurEtatInvalide, ErreurJourneeCloturee } from '@/donnees/erreurs';
import { cloturerJournee } from '@/donnees/journees';
import { listerOperations } from '@/donnees/operations';
import { analyserFichier, annulerImport, importerEnBrouillon, validerImport, type FichierSource } from './importeur';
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

    const forcees = await analyserFichier(fichier(), generique, { maintenant, forcerDoublons: new Set([2]) });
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

  it('un doublon probable avec une opération en base est importé en brouillon', async () => {
    const premier = await analyser(fichier('Date;Heure;Opérateur;Type;Montant\n29/11/2026;10:00;WU;Envoi;150,00'));
    await importerEnBrouillon({ fichier: fichier(), empreinte: premier.empreinte, profilId: null, analyse: premier.analyse });
    const second = await analyser(fichier('Date;Heure;Opérateur;Type;Montant\n29/11/2026;10:05;WU;Envoi;150,00', 'autre.csv'));
    expect(second.analyse.lignes[0]).toMatchObject({ statut: 'avertissement', aImporter: true, doublon: { niveau: 'probable', source: 'base' } });
  });
});
