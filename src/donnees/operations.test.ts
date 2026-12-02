// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { SaisieOperation } from '@/domaine/schemas';
import { db, viderBase } from './db';
import { ErreurConflitVersion, ErreurEtatInvalide, ErreurIntrouvable, ErreurJourneeCloturee, ErreurValidation } from './erreurs';
import { cloturerJournee, rouvrirJournee } from './journees';
import {
  annulerOperation,
  creerOperation,
  listerOperations,
  listerOperationsDuJour,
  modifierOperation,
  predicatOperations,
  type FiltresOperations,
  obtenirOperation,
  purgerOperation,
  purgerOperations,
  restaurerOperation,
  supprimerOperation,
  trouverDoublonsPotentiels,
  validerOperation,
} from './operations';
import { mettreAJourParametres } from './parametres';

const saisie = (partiel: Partial<SaisieOperation> = {}): SaisieOperation => ({
  dateHeure: '2026-11-30T10:00:00.000Z',
  operateur: 'WU',
  type: 'ENVOI',
  montantCentimes: 15_000,
  ...partiel,
});

beforeEach(async () => {
  await viderBase();
});

describe('creerOperation', () => {
  it('crée une opération complète avec champs dérivés, audit et outbox dans la même transaction', async () => {
    const op = await creerOperation(saisie({ mtcn: ' 123-456 7890 ', client: '  Mme Diallo ', fraisCentimes: 700 }));
    expect(op).toMatchObject({
      jour: '2026-11-30',
      operateur: 'WU',
      type: 'ENVOI',
      montantCentimes: 15_000,
      devise: 'EUR',
      fraisCentimes: 700,
      commissionCentimes: 0,
      statut: 'validee',
      mtcn: '123-456 7890',
      client: 'Mme Diallo',
      refNormalisee: '1234567890',
      empreinte: 'WU|ENVOI|15000|2026-11-30|1234567890',
      version: 1,
      creePar: 'Caisse 1',
      modifiePar: 'Caisse 1',
      supprimeLe: null,
      supprimePar: null,
    });
    expect(op.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(op.creeLe).toBe(op.modifieLe);
    expect(await obtenirOperation(op.id)).toEqual(op);

    const audit = await db.audit.toArray();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'creation', entite: 'operation', entiteId: op.id, poste: 'Caisse 1' });
    expect(audit[0]!.resume).toMatch(/Western Union/);
    expect(audit[0]!.apres).toEqual(op);

    const outbox = (await db.outbox.toArray()).filter((o) => o.entite !== 'audit');
    expect(outbox).toEqual([
      expect.objectContaining({ entite: 'operation', entiteId: op.id, action: 'upsert', version: 1 }),
    ]);
  });

  it('normalise la date en ISO UTC et retire les textes vides', async () => {
    const op = await creerOperation(saisie({ dateHeure: '2026-11-30T11:00:00+01:00', reference: '   ', commentaire: '' }));
    expect(op.dateHeure).toBe('2026-11-30T10:00:00.000Z');
    expect(op).not.toHaveProperty('reference');
    expect(op).not.toHaveProperty('commentaire');
  });

  it('refuse une saisie invalide sans rien écrire', async () => {
    await expect(creerOperation(saisie({ montantCentimes: 0 }))).rejects.toBeInstanceOf(ErreurValidation);
    await expect(creerOperation(saisie({ montantCentimes: 0 }))).rejects.toThrow(/strictement positif/);
    expect(await db.operations.count()).toBe(0);
    expect(await db.audit.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
  });

  it('utilise le nom du poste des paramètres', async () => {
    await mettreAJourParametres({ nomPoste: 'Comptoir' });
    const op = await creerOperation(saisie());
    expect(op.creePar).toBe('Comptoir');
  });

  it('peut créer un brouillon', async () => {
    const op = await creerOperation(saisie({ statut: 'brouillon' }));
    expect(op.statut).toBe('brouillon');
  });
});

describe('modifier / valider / annuler', () => {
  it('modifie, incrémente la version et trace avant/après', async () => {
    const op = await creerOperation(saisie());
    const modifiee = await modifierOperation(op.id, { montantCentimes: 20_000, dateHeure: '2026-11-29T10:00:00.000Z' });
    expect(modifiee).toMatchObject({ montantCentimes: 20_000, jour: '2026-11-29', version: 2, creeLe: op.creeLe });
    expect(modifiee.empreinte).toBe('WU|ENVOI|20000|2026-11-29|');
    const audit = await db.audit.where('action').equals('modification').toArray();
    expect(audit).toHaveLength(1);
    expect(audit[0]!.avant).toMatchObject({ montantCentimes: 15_000 });
    expect(audit[0]!.apres).toMatchObject({ montantCentimes: 20_000 });
    expect((await db.outbox.toArray()).filter((o) => o.entite !== 'audit')).toHaveLength(2);
  });

  it('permet d’effacer un champ texte en passant une chaîne vide', async () => {
    const op = await creerOperation(saisie({ client: 'M. Martin' }));
    const modifiee = await modifierOperation(op.id, { client: '' });
    expect(modifiee).not.toHaveProperty('client');
  });

  it('détecte un conflit de version', async () => {
    const op = await creerOperation(saisie());
    await modifierOperation(op.id, { commentaire: 'a' });
    await expect(modifierOperation(op.id, { commentaire: 'b' }, { versionAttendue: 1 })).rejects.toBeInstanceOf(
      ErreurConflitVersion,
    );
  });

  it('valide un brouillon (une seule fois)', async () => {
    const op = await creerOperation(saisie({ statut: 'brouillon' }));
    const validee = await validerOperation(op.id);
    expect(validee.statut).toBe('validee');
    await expect(validerOperation(op.id)).rejects.toBeInstanceOf(ErreurEtatInvalide);
    expect(await db.audit.where('action').equals('validation').count()).toBe(1);
  });

  it('annule avec un motif obligatoire', async () => {
    const op = await creerOperation(saisie());
    await expect(annulerOperation(op.id, '  ')).rejects.toBeInstanceOf(ErreurValidation);
    const annulee = await annulerOperation(op.id, 'Client parti sans payer');
    expect(annulee).toMatchObject({ statut: 'annulee', motifAnnulation: 'Client parti sans payer', version: 2 });
    await expect(annulerOperation(op.id, 'encore')).rejects.toBeInstanceOf(ErreurEtatInvalide);
    await expect(modifierOperation(op.id, { montantCentimes: 1 })).rejects.toBeInstanceOf(ErreurEtatInvalide);
  });

  it('lève ErreurIntrouvable sur un identifiant inconnu', async () => {
    await expect(modifierOperation('inconnu', {})).rejects.toBeInstanceOf(ErreurIntrouvable);
    await expect(supprimerOperation('inconnu')).rejects.toBeInstanceOf(ErreurIntrouvable);
  });
});

describe('corbeille', () => {
  it('supprime logiquement, restaure, puis purge en conservant l’audit', async () => {
    const op = await creerOperation(saisie());
    const supprimee = await supprimerOperation(op.id);
    expect(supprimee.supprimeLe).not.toBeNull();
    expect(supprimee.supprimePar).toBe('Caisse 1');
    expect((await listerOperations()).total).toBe(0);
    expect((await listerOperations({ supprimees: 'seulement' })).elements.map((o) => o.id)).toEqual([op.id]);
    expect((await listerOperations({ supprimees: 'inclure' })).total).toBe(1);
    await expect(supprimerOperation(op.id)).rejects.toBeInstanceOf(ErreurEtatInvalide);

    const restauree = await restaurerOperation(op.id);
    expect(restauree.supprimeLe).toBeNull();
    await expect(restaurerOperation(op.id)).rejects.toBeInstanceOf(ErreurEtatInvalide);
    await expect(purgerOperation(op.id)).rejects.toBeInstanceOf(ErreurEtatInvalide);

    await supprimerOperation(op.id);
    await purgerOperation(op.id);
    expect(await obtenirOperation(op.id)).toBeUndefined();
    const actions = (await db.audit.orderBy('horodatage').toArray()).map((a) => a.action);
    expect(actions).toEqual(['creation', 'suppression', 'restauration', 'suppression', 'purge']);
    const purge = await db.audit.where('action').equals('purge').first();
    expect(purge?.avant).toMatchObject({ id: op.id });
    const outbox = await db.outbox.toArray();
    expect(outbox.at(-1)).toMatchObject({ action: 'delete', entiteId: op.id });
  });

  it('purgerOperations vide plusieurs éléments de la corbeille', async () => {
    const a = await creerOperation(saisie());
    const b = await creerOperation(saisie({ montantCentimes: 1 }));
    await supprimerOperation(a.id);
    await supprimerOperation(b.id);
    expect(await purgerOperations([a.id, b.id])).toBe(2);
    expect(await db.operations.count()).toBe(0);
  });
});

describe('verrou de journée clôturée', () => {
  it('bloque toute écriture datée d’un jour clôturé, y compris les déplacements', async () => {
    const op = await creerOperation(saisie({ dateHeure: '2026-11-30T10:00:00.000Z' }));
    const autre = await creerOperation(saisie({ dateHeure: '2026-11-28T10:00:00.000Z' }));
    await cloturerJournee('2026-11-30');

    await expect(creerOperation(saisie({ dateHeure: '2026-11-30T12:00:00.000Z' }))).rejects.toBeInstanceOf(
      ErreurJourneeCloturee,
    );
    await expect(modifierOperation(op.id, { montantCentimes: 1 })).rejects.toBeInstanceOf(ErreurJourneeCloturee);
    await expect(modifierOperation(op.id, { dateHeure: '2026-11-28T10:00:00.000Z' })).rejects.toBeInstanceOf(
      ErreurJourneeCloturee,
    );
    await expect(modifierOperation(autre.id, { dateHeure: '2026-11-30T09:00:00.000Z' })).rejects.toBeInstanceOf(
      ErreurJourneeCloturee,
    );
    await expect(annulerOperation(op.id, 'motif valable')).rejects.toBeInstanceOf(ErreurJourneeCloturee);
    await expect(supprimerOperation(op.id)).rejects.toThrow(/clôturée/);
    expect(await db.audit.where('entite').equals('operation').count()).toBe(2);

    await rouvrirJournee('2026-11-30', 'Oubli d’une réception en fin de journée');
    await expect(modifierOperation(op.id, { montantCentimes: 1 })).resolves.toMatchObject({ montantCentimes: 1 });
  });

  it('bloque la restauration vers un jour clôturé', async () => {
    const op = await creerOperation(saisie());
    await supprimerOperation(op.id);
    await cloturerJournee(op.jour);
    await expect(restaurerOperation(op.id)).rejects.toBeInstanceOf(ErreurJourneeCloturee);
  });
});

describe('listerOperations', () => {
  beforeEach(async () => {
    await creerOperation(saisie({ dateHeure: '2026-11-28T09:00:00.000Z', operateur: 'WU', montantCentimes: 5_000, client: 'Hélène Durand' }));
    await creerOperation(saisie({ dateHeure: '2026-11-29T09:00:00.000Z', operateur: 'RIA', type: 'RECEPTION', montantCentimes: 12_000, mtcn: '555-111' }));
    await creerOperation(saisie({ dateHeure: '2026-11-30T09:00:00.000Z', operateur: 'MG', montantCentimes: 30_000, statut: 'brouillon' }));
    await creerOperation(saisie({ dateHeure: '2026-11-30T15:00:00.000Z', operateur: 'WU', montantCentimes: 800, commentaire: 'Remboursement partiel' }));
  });

  it('donne les mêmes éléments, ordre et total que le filtre en mémoire (chemins indexés compris)', async () => {
    // Jeu varié : statuts, corbeille, plusieurs opérations à la même heure, plusieurs jours.
    const a = await creerOperation(saisie({ dateHeure: '2026-11-29T09:00:00.000Z', operateur: 'MG', statut: 'brouillon' }));
    const b = await creerOperation(saisie({ dateHeure: '2026-11-30T15:00:00.000Z', operateur: 'RIA' }));
    const c = await creerOperation(saisie({ dateHeure: '2026-11-27T08:00:00.000Z', operateur: 'WU', statut: 'brouillon' }));
    await annulerOperation(b.id, 'Erreur de saisie');
    await supprimerOperation(a.id);
    await supprimerOperation(c.id);
    const toutes = await db.operations.toArray();
    const ordre = (x: { jour: string; dateHeure: string; id: string }, y: { jour: string; dateHeure: string; id: string }) =>
      y.jour.localeCompare(x.jour) || y.dateHeure.localeCompare(x.dateHeure) || (y.id < x.id ? -1 : y.id > x.id ? 1 : 0);
    const cas: FiltresOperations[] = [
      {},
      { supprimees: 'inclure' },
      { supprimees: 'seulement' },
      { debut: '2026-11-29' },
      { debut: '2026-11-28', fin: '2026-11-29', supprimees: 'seulement' },
      { statuts: ['brouillon'] },
      { statuts: ['brouillon'], supprimees: 'inclure' },
      { statuts: ['annulee', 'brouillon'], fin: '2026-11-30' },
      { statuts: ['validee'] },
      { statuts: ['brouillon'], operateurs: ['MG'], supprimees: 'inclure' },
    ];
    for (const filtres of cas) {
      for (const pagination of [{}, { offset: 1, limite: 2 }, { tri: 'date_asc' as const, limite: 3 }]) {
        const attendu = toutes.filter(predicatOperations(filtres)).sort(ordre);
        if (pagination.tri === 'date_asc') attendu.reverse();
        const offset = pagination.offset ?? 0;
        const limite = pagination.limite ?? 50;
        const page = await listerOperations(filtres, pagination);
        const contexte = JSON.stringify({ filtres, pagination });
        expect(page.total, contexte).toBe(attendu.length);
        expect(page.elements.map((o) => o.id), contexte).toEqual(attendu.slice(offset, offset + limite).map((o) => o.id));
      }
    }
  });

  it('trie par date décroissante par défaut et pagine avec le total', async () => {
    const page = await listerOperations({}, { offset: 1, limite: 2 });
    expect(page.total).toBe(4);
    expect(page.elements.map((o) => o.dateHeure)).toEqual(['2026-11-30T09:00:00.000Z', '2026-11-29T09:00:00.000Z']);
    expect(page).toMatchObject({ offset: 1, limite: 2 });
  });

  it('trie par date croissante ou par montant', async () => {
    expect((await listerOperations({}, { tri: 'date_asc' })).elements[0]!.jour).toBe('2026-11-28');
    expect((await listerOperations({}, { tri: 'montant_desc' })).elements.map((o) => o.montantCentimes)).toEqual([
      30_000, 12_000, 5_000, 800,
    ]);
    expect((await listerOperations({}, { tri: 'montant_asc', limite: 1 })).elements[0]!.montantCentimes).toBe(800);
  });

  it('filtre par période, opérateurs, types, statuts et montants (combinables)', async () => {
    expect((await listerOperations({ debut: '2026-11-29', fin: '2026-11-30' })).total).toBe(3);
    expect((await listerOperations({ operateurs: ['WU'] })).total).toBe(2);
    expect((await listerOperations({ types: ['RECEPTION'] })).total).toBe(1);
    expect((await listerOperations({ statuts: ['brouillon'] })).total).toBe(1);
    expect((await listerOperations({ montantMinCentimes: 5_000, montantMaxCentimes: 12_000 })).total).toBe(2);
    expect((await listerOperations({ operateurs: ['WU'], debut: '2026-11-30', montantMaxCentimes: 1_000 })).total).toBe(1);
  });

  it('recherche texte insensible aux accents sur client, MTCN (normalisé), référence, commentaire', async () => {
    expect((await listerOperations({ texte: 'helene' })).total).toBe(1);
    expect((await listerOperations({ texte: '555111' })).total).toBe(1);
    expect((await listerOperations({ texte: '555-1' })).total).toBe(1);
    expect((await listerOperations({ texte: 'REMBOURSEMENT' })).total).toBe(1);
    expect((await listerOperations({ texte: 'introuvable' })).total).toBe(0);
  });

  it('listerOperationsDuJour renvoie les opérations non supprimées du jour, dans l’ordre chronologique', async () => {
    const jour = await listerOperationsDuJour('2026-11-30');
    expect(jour.map((o) => o.dateHeure)).toEqual(['2026-11-30T09:00:00.000Z', '2026-11-30T15:00:00.000Z']);
  });
});

describe('trouverDoublonsPotentiels', () => {
  it('signale les doublons forts et probables d’une saisie', async () => {
    const existante = await creerOperation(saisie({ mtcn: '999-000', dateHeure: '2026-11-30T10:00:00.000Z' }));
    const fort = await trouverDoublonsPotentiels(saisie({ mtcn: '999000', dateHeure: '2026-11-30T18:00:00.000Z', montantCentimes: 1 }));
    expect(fort.niveau).toBe('fort');
    expect(fort.forts.map((o) => o.id)).toEqual([existante.id]);

    const probable = await trouverDoublonsPotentiels(saisie({ dateHeure: '2026-11-30T10:05:00.000Z' }));
    expect(probable.niveau).toBe('probable');

    const aucun = await trouverDoublonsPotentiels(saisie({ dateHeure: '2026-11-30T12:00:00.000Z' }));
    expect(aucun.niveau).toBeNull();

    const soiMeme = await trouverDoublonsPotentiels({ ...saisie({ mtcn: '999000' }), id: existante.id });
    expect(soiMeme.niveau).toBeNull();
  });
});
