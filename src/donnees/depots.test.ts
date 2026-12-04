// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { SaisieDepot } from '@/domaine/schemas';
import { db, viderBase } from './db';
import {
  annulerDepot,
  creerDepot,
  listerDepots,
  modifierDepot,
  obtenirDepot,
  purgerDepot,
  restaurerDepot,
  supprimerDepot,
} from './depots';
import { ErreurJourneeCloturee, ErreurValidation } from './erreurs';
import { cloturerJournee } from './journees';
import { ajouterPieceJointe, obtenirPieceJointe, supprimerPieceJointe, TAILLE_MAX_PIECE_JOINTE_OCTETS } from './piecesJointes';

const saisie = (partiel: Partial<SaisieDepot> = {}): SaisieDepot => ({
  dateHeure: '2026-11-30T16:00:00.000Z',
  montantCentimes: 50_000,
  repartition: [
    { operateur: 'WU', montantCentimes: 30_000 },
    { operateur: 'RIA', montantCentimes: 20_000 },
  ],
  ...partiel,
});

beforeEach(async () => {
  await viderBase();
});

describe('dépôts', () => {
  it('crée un dépôt réparti, masque le compte, trace audit et outbox', async () => {
    const depot = await creerDepot(saisie({ compteMasque: 'FR76 3000 1007 9412 3456 7890 185', banque: ' Banque Postale ' }));
    expect(depot).toMatchObject({
      jour: '2026-11-30',
      devise: 'EUR',
      statut: 'valide',
      compteMasque: '•••• 0185',
      banque: 'Banque Postale',
      version: 1,
    });
    expect(await db.audit.where('[entite+entiteId]').equals(['depot', depot.id]).count()).toBe(1);
    expect(await db.outbox.where('entite').equals('depot').count()).toBe(1);
    expect(await db.outbox.where('entite').equals('audit').count()).toBe(1);
  });

  it('refuse une répartition dont la somme diffère du montant', async () => {
    await expect(creerDepot(saisie({ montantCentimes: 1 }))).rejects.toBeInstanceOf(ErreurValidation);
    await expect(creerDepot(saisie({ montantCentimes: 1 }))).rejects.toThrow(/répartition/);
    expect(await db.depots.count()).toBe(0);
  });

  it('enregistre une pièce jointe dans la même transaction et la remplace / retire', async () => {
    const fichier = new File(['%PDF-1.4'], 'bordereau.pdf', { type: 'application/pdf' });
    const depot = await creerDepot(saisie(), { pieceJointe: fichier });
    expect(depot.pieceJointeId).toBeDefined();
    const pj = await obtenirPieceJointe(depot.pieceJointeId!);
    expect(pj).toMatchObject({ nom: 'bordereau.pdf', typeMime: 'application/pdf', tailleOctets: 8 });
    expect(await pj!.contenu.text()).toBe('%PDF-1.4');

    const image = new File(['img'], 'photo.jpg', { type: 'image/jpeg' });
    const remplace = await modifierDepot(depot.id, {}, { pieceJointe: image });
    expect(remplace.pieceJointeId).not.toBe(depot.pieceJointeId);
    expect(await obtenirPieceJointe(depot.pieceJointeId!)).toBeUndefined();

    const sansPj = await modifierDepot(depot.id, {}, { pieceJointe: null });
    expect(sansPj).not.toHaveProperty('pieceJointeId');
    expect(await db.piecesJointes.count()).toBe(0);
  });

  it('refuse une pièce jointe trop lourde ou d’un type non autorisé', async () => {
    const html = new File(['<p>'], 'page.html', { type: 'text/html' });
    await expect(creerDepot(saisie(), { pieceJointe: html })).rejects.toThrow(/photos \(JPEG, PNG, WebP, HEIC\) et les PDF/);
    // Revue #17 : un SVG (« image ») est refusé lui aussi.
    const svg = new File(['<svg/>'], 'bordereau.svg', { type: 'image/svg+xml' });
    await expect(creerDepot(saisie(), { pieceJointe: svg })).rejects.toThrow(/photos \(JPEG, PNG, WebP, HEIC\) et les PDF/);
    const lourd = new Blob([new Uint8Array(TAILLE_MAX_PIECE_JOINTE_OCTETS + 1)], { type: 'image/png' });
    await expect(ajouterPieceJointe(lourd, 'scan.png')).rejects.toThrow(/10 Mo/);
    expect(await db.depots.count()).toBe(0);
  });

  it('ajouterPieceJointe / supprimerPieceJointe autonomes', async () => {
    const pj = await ajouterPieceJointe(new Blob(['x'], { type: 'image/png' }), 'recu.png');
    expect(pj.nom).toBe('recu.png');
    await supprimerPieceJointe(pj.id);
    expect(await obtenirPieceJointe(pj.id)).toBeUndefined();
  });

  it('modifie, annule (motif), supprime, restaure et purge (avec la pièce jointe)', async () => {
    const fichier = new File(['x'], 'recu.png', { type: 'image/png' });
    const depot = await creerDepot(saisie(), { pieceJointe: fichier });
    const modifie = await modifierDepot(depot.id, {
      montantCentimes: 40_000,
      repartition: [{ operateur: 'MG', montantCentimes: 40_000 }],
    });
    expect(modifie).toMatchObject({ montantCentimes: 40_000, version: 2 });
    await expect(annulerDepot(depot.id, '')).rejects.toBeInstanceOf(ErreurValidation);
    expect(await annulerDepot(depot.id, 'Dépôt saisi deux fois')).toMatchObject({ statut: 'annule' });
    expect((await supprimerDepot(depot.id)).supprimeLe).not.toBeNull();
    expect((await listerDepots()).total).toBe(0);
    expect((await listerDepots({ supprimees: 'seulement' })).total).toBe(1);
    expect((await restaurerDepot(depot.id)).supprimeLe).toBeNull();
    await supprimerDepot(depot.id);
    await purgerDepot(depot.id);
    expect(await obtenirDepot(depot.id)).toBeUndefined();
    expect(await db.piecesJointes.count()).toBe(0);
    expect((await db.audit.toArray()).map((a) => a.action)).toEqual([
      'creation',
      'modification',
      'annulation',
      'suppression',
      'restauration',
      'suppression',
      'purge',
    ]);
  });

  it('efface explicitement les champs facultatifs passés à null (compte, banque, référence, commentaire)', async () => {
    const depot = await creerDepot(saisie({ compteMasque: '12345678', banque: 'Banque Postale', reference: 'BORD-1', commentaire: 'Lundi' }));
    expect(depot).toMatchObject({ compteMasque: '•••• 5678', banque: 'Banque Postale', reference: 'BORD-1', commentaire: 'Lundi' });

    const modifie = await modifierDepot(depot.id, { compteMasque: null, banque: null }, { versionAttendue: depot.version });
    expect(modifie.compteMasque).toBeUndefined();
    expect(modifie.banque).toBeUndefined();
    // Les champs absents (undefined) restent inchangés.
    expect(modifie).toMatchObject({ reference: 'BORD-1', commentaire: 'Lundi', montantCentimes: 50_000, version: 2 });
    const relu = await obtenirDepot(depot.id);
    expect(relu).not.toHaveProperty('compteMasque');
    expect(relu).not.toHaveProperty('banque');

    const final = await modifierDepot(depot.id, { reference: null, commentaire: null });
    expect(final).not.toHaveProperty('reference');
    expect(final).not.toHaveProperty('commentaire');

    const audit = await db.audit.where('[entite+entiteId]').equals(['depot', depot.id]).toArray();
    const effacement = audit.find((e) => e.action === 'modification');
    expect(effacement?.avant).toMatchObject({ compteMasque: '•••• 5678', banque: 'Banque Postale' });
    expect(effacement?.apres).not.toHaveProperty('compteMasque');
  });

  it('refuse null pour un champ obligatoire', async () => {
    const depot = await creerDepot(saisie());
    await expect(modifierDepot(depot.id, { montantCentimes: null } as never)).rejects.toBeInstanceOf(ErreurValidation);
    expect((await obtenirDepot(depot.id))?.version).toBe(1);
  });

  it('respecte le verrou des journées clôturées', async () => {
    const depot = await creerDepot(saisie());
    await cloturerJournee('2026-11-30');
    await expect(creerDepot(saisie())).rejects.toBeInstanceOf(ErreurJourneeCloturee);
    await expect(modifierDepot(depot.id, { commentaire: 'x' })).rejects.toBeInstanceOf(ErreurJourneeCloturee);
    await expect(supprimerDepot(depot.id)).rejects.toBeInstanceOf(ErreurJourneeCloturee);
  });

  it('liste et filtre par période, opérateur et texte', async () => {
    await creerDepot(saisie({ reference: 'BORD-1' }));
    await creerDepot(
      saisie({ dateHeure: '2026-11-28T16:00:00.000Z', montantCentimes: 100, repartition: [{ operateur: 'MG', montantCentimes: 100 }] }),
    );
    expect((await listerDepots()).elements.map((d) => d.jour)).toEqual(['2026-11-30', '2026-11-28']);
    expect((await listerDepots({ debut: '2026-11-29' })).total).toBe(1);
    expect((await listerDepots({ operateurs: ['MG'] })).total).toBe(1);
    expect((await listerDepots({ texte: 'bord' })).total).toBe(1);
  });
});
