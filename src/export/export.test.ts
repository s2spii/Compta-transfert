import { describe, expect, it, vi } from 'vitest';
import { recapJournee } from '@/domaine/calculs/journee';
import { journalBalance } from '@/domaine/calculs/balances';
import { fabriquerDepot, fabriquerOperation, parametres } from '@/test/fabriques';
import {
  colonnesDepots,
  colonnesJournalBalance,
  colonnesOperations,
  colonnesRecapJournee,
  lignesRecapJournee,
} from './colonnes';
import { genererCsv } from './csv';
import { genererPdfTableau } from './pdf';
import { nomFichierExport, telechargerBlob } from './telechargement';

const p = parametres();

describe('colonnes standard', () => {
  it('opérations', () => {
    const op = fabriquerOperation({
      dateHeure: '2026-12-01T13:05:00.000Z',
      operateur: 'MG',
      type: 'RECEPTION',
      montantCentimes: 4_550,
      fraisCentimes: 0,
      mtcn: '12345678',
      client: 'Awa',
    });
    const [entete, ligne] = genererCsv(colonnesOperations, [op]).slice(1).split('\r\n');
    expect(entete).toBe(
      'Date et heure;Opérateur;Type;Statut;Montant;Devise;Frais;Commission;MTCN;Référence;Client;Commentaire;Motif d’annulation;Poste;Identifiant',
    );
    expect(ligne).toBe(`01/12/2026 14:05;MoneyGram;Réception;Validée;45,50;EUR;0,00;0,00;12345678;;Awa;;;Caisse 1;${op.id}`);
  });

  it('dépôts (répartition par opérateur)', () => {
    const d = fabriquerDepot({
      dateHeure: '2026-12-01T16:00:00.000Z',
      repartition: [
        { operateur: 'WU', montantCentimes: 3_000 },
        { operateur: 'MG', montantCentimes: 1_000 },
      ],
      reference: 'B1',
    });
    const ligne = genererCsv(colonnesDepots, [d]).split('\r\n')[1];
    expect(ligne).toBe(`01/12/2026 17:00;40,00;EUR;30,00;0,00;10,00;B1;;;Validé;;;${d.id}`);
  });

  it('journal de balance', () => {
    const journal = journalBalance([fabriquerOperation({ dateHeure: '2026-12-01T09:00:00.000Z', montantCentimes: 1_000, mtcn: 'X1' })], [], p);
    const ligne = genererCsv(colonnesJournalBalance, journal).split('\r\n')[1];
    expect(ligne).toBe('01/12/2026 10:00;Western Union;Envoi;X1;10,00;10,00;10,00;10,00');
  });

  it('récapitulatif de journée (une ligne par opérateur + total)', () => {
    const recap = recapJournee('2026-12-01', [fabriquerOperation({ dateHeure: '2026-12-01T09:00:00.000Z', montantCentimes: 1_000 })], [], undefined, p);
    const lignes = lignesRecapJournee(recap);
    expect(lignes.map((l) => l.libelle)).toEqual(['Western Union', 'RIA', 'MoneyGram', 'Total']);
    const csv = genererCsv(colonnesRecapJournee, lignes).slice(1).split('\r\n');
    expect(csv[0]).toBe(
      'Opérateur;Ouverture;Envois (nombre);Envois;Frais;Part des frais dans la balance;Réceptions (nombre);Réceptions;Dépôts;Dépôts déduits de la balance;Clôture calculée;Constatée;Écart',
    );
    expect(csv[1]).toBe('Western Union;0,00;1;10,00;0,00;0,00;0;0,00;0,00;0,00;10,00;;');
  });

  it('récapitulatif de journée : les colonnes s’additionnent avec frais inclus et dépôts sans effet (#15)', () => {
    const pFrais = parametres({ fraisDansBalance: { WU: 'frais_moins_commission', RIA: 'aucun', MG: 'aucun' }, depotsReduisentBalance: false });
    const recap = recapJournee(
      '2026-12-01',
      [fabriquerOperation({ dateHeure: '2026-12-01T09:00:00.000Z', montantCentimes: 10_000, fraisCentimes: 500, commissionCentimes: 150 })],
      [fabriquerDepot({ dateHeure: '2026-12-01T16:00:00.000Z', montantCentimes: 4_000 })],
      undefined,
      pFrais,
    );
    const csv = genererCsv(colonnesRecapJournee, lignesRecapJournee(recap)).slice(1).split('\r\n');
    // 0 + 100 + 3,50 − 0 − 0 = 103,50 ; « Frais » (5,00) reste une information.
    expect(csv[1]).toBe('Western Union;0,00;1;100,00;5,00;3,50;0;0,00;40,00;0,00;103,50;;');
  });
});

describe('téléchargement', () => {
  it('nomFichierExport : nom sûr et horodaté', () => {
    expect(nomFichierExport('Opérations du jour', 'csv', new Date(2026, 11, 1, 14, 5))).toBe('operations-du-jour_2026-12-01_1405.csv');
  });

  it('telechargerBlob crée un lien temporaire et libère l’URL', () => {
    vi.useFakeTimers();
    const creer = vi.fn(() => 'blob:x');
    const revoquer = vi.fn();
    Object.assign(URL, { createObjectURL: creer, revokeObjectURL: revoquer });
    const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    telechargerBlob(new Blob(['a']), 'test.csv');
    expect(creer).toHaveBeenCalledOnce();
    expect(clic).toHaveBeenCalledOnce();
    expect(document.querySelector('a[download]')).toBeNull();
    vi.runAllTimers();
    expect(revoquer).toHaveBeenCalledWith('blob:x');
    vi.useRealTimers();
  });
});

describe('genererPdfTableau', () => {
  it('produit un PDF (jsPDF chargé à la demande)', async () => {
    const blob = await genererPdfTableau({
      titre: 'Opérations du 01/12/2026',
      sousTitre: 'Caisse 1',
      colonnes: colonnesOperations,
      lignes: [fabriquerOperation({ client: 'Hélène — œuvre' })],
      totaux: ['Total', null, null, null, '100,00 €'],
      orientation: 'paysage',
    });
    expect(blob.type).toBe('application/pdf');
    const debut = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()).slice(0, 5));
    expect(debut).toBe('%PDF-');
  });
});

describe('exporterCsv / exporterPdf', () => {
  it('télécharge et trace l’export dans l’audit', async () => {
    const { exporterCsv, exporterPdf } = await import('./exporter');
    const { db, viderBase } = await import('@/donnees/db');
    await viderBase();
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:y'), revokeObjectURL: vi.fn() });
    const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const lignes = [fabriquerOperation()];
    await exporterCsv({ colonnes: colonnesOperations, lignes, nomFichier: 'Opérations', objet: 'opérations du 01/12/2026' });
    await exporterPdf({ colonnes: colonnesOperations, lignes, nomFichier: 'Opérations', objet: 'opérations', titre: 'Opérations' });
    expect(clic).toHaveBeenCalledTimes(2);
    const audit = await db.audit.toArray();
    expect(audit.map((a) => a.resume)).toEqual([
      'Export CSV : opérations du 01/12/2026 (1 ligne)',
      'Export PDF : opérations (1 ligne)',
    ]);
  });
});
