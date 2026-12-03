// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { parametresParDefaut } from '@/domaine/parametres';
import { TAILLE_MORCEAU_PIECE } from '@/domaine/synchro';
import { fabriquerJournee, fabriquerOperation } from '@/test/fabriques';
import { db, viderBase } from '../db';
import { creerOperation } from '../operations';
import { mettreAJourParametres } from '../parametres';
import { ajouterPieceJointe } from '../piecesJointes';
import { creerProfil } from '../profilsImport';
import {
  appliquerDistant,
  ErreurDonneeDistante,
  idEnregistrement,
  lireLocal,
  remplirOutboxAudit,
  remplirOutboxComplete,
} from './serialisation';

beforeEach(async () => {
  await viderBase();
});

const saisie = { dateHeure: '2026-11-20T10:00:00.000Z', operateur: 'WU' as const, type: 'ENVOI' as const, montantCentimes: 10_000 };

describe('identifiants et lecture locale', () => {
  it('idEnregistrement : jour, singleton des paramètres, id sinon', () => {
    expect(idEnregistrement('journees', { jour: '2026-11-20' })).toBe('2026-11-20');
    expect(idEnregistrement('parametres', { cle: 'parametres' })).toBe('parametres');
    expect(idEnregistrement('operations', { id: 'op-1' })).toBe('op-1');
    expect(idEnregistrement('audit', { id: 'a-1' })).toBe('a-1');
  });

  it('lireLocal : justificatif sans contenu mais avec morceaux, paramètres réduits au sous-ensemble synchronisé', async () => {
    const pj = await ajouterPieceJointe(new Blob([new Uint8Array(TAILLE_MORCEAU_PIECE + 10)], { type: 'image/png' }), 'scan.png');
    const lu = await lireLocal('piecesJointes', pj.id);
    expect(lu).toEqual({ id: pj.id, nom: 'scan.png', typeMime: 'image/png', tailleOctets: TAILLE_MORCEAU_PIECE + 10, creeLe: pj.creeLe, morceaux: 2 });

    expect(await lireLocal('parametres', 'parametres')).toBeUndefined();
    await mettreAJourParametres({ nomPoste: 'PC', toleranceEcartCentimes: 250 });
    const p = await lireLocal('parametres', 'parametres');
    expect(p).toMatchObject({ toleranceEcartCentimes: 250, deviseParDefaut: 'EUR' });
    expect(p).not.toHaveProperty('nomPoste');
    expect(p).not.toHaveProperty('verrouillage');
    expect(p).not.toHaveProperty('derniereSauvegardeLe');
    expect(typeof p?.modifieLe).toBe('string');

    expect(await lireLocal('operations', 'absente')).toBeUndefined();
  });
});

describe('appliquerDistant', () => {
  it('écrit sans outbox ni audit, et null supprime', async () => {
    const op = fabriquerOperation();
    await appliquerDistant('operations', op.id, op as unknown as Record<string, unknown>);
    expect(await db.operations.get(op.id)).toEqual(op);
    const journee = fabriquerJournee({ jour: '2026-11-20' });
    await appliquerDistant('journees', journee.jour, journee as unknown as Record<string, unknown>);
    expect(await db.journees.get('2026-11-20')).toEqual(journee);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.audit.count()).toBe(0);

    await appliquerDistant('operations', op.id, null);
    expect(await db.operations.get(op.id)).toBeUndefined();
    expect(await db.outbox.count()).toBe(0);
  });

  it('donnée refusée par le schéma ou mal adressée → ErreurDonneeDistante, rien n’est écrit', async () => {
    const op = fabriquerOperation();
    await expect(appliquerDistant('operations', op.id, { ...op, montantCentimes: -5 })).rejects.toBeInstanceOf(ErreurDonneeDistante);
    await expect(appliquerDistant('operations', 'autre-id', op as unknown as Record<string, unknown>)).rejects.toBeInstanceOf(ErreurDonneeDistante);
    await expect(appliquerDistant('journees', '2026-11-21', fabriquerJournee({ jour: '2026-11-20' }) as unknown as Record<string, unknown>)).rejects.toBeInstanceOf(
      ErreurDonneeDistante,
    );
    await expect(appliquerDistant('audit', 'a', null)).rejects.toBeInstanceOf(ErreurDonneeDistante);
    await expect(appliquerDistant('parametres', 'parametres', null)).rejects.toBeInstanceOf(ErreurDonneeDistante);
    expect(await db.operations.count()).toBe(0);
  });

  it('paramètres : sous-ensemble complet exigé, champs locaux conservés', async () => {
    await mettreAJourParametres({ nomPoste: 'Téléphone' });
    const distant = {
      deviseParDefaut: 'EUR',
      fraisDansBalance: { WU: 'frais', RIA: 'aucun', MG: 'aucun' },
      depotsReduisentBalance: false,
      seuilMontantInhabituelCentimes: 1,
      seuilSoldeNegatifCentimes: 2,
      toleranceEcartCentimes: 3,
      fenetreDoublonMinutes: 4,
      rappelSauvegardeJours: 5,
      modifieLe: '2026-12-01T10:00:00.000Z',
    };
    const { toleranceEcartCentimes: _manquant, ...incomplet } = distant;
    await expect(appliquerDistant('parametres', 'parametres', incomplet)).rejects.toBeInstanceOf(ErreurDonneeDistante);
    await expect(appliquerDistant('parametres', 'parametres', { ...distant, fenetreDoublonMinutes: 'x' })).rejects.toBeInstanceOf(ErreurDonneeDistante);

    const outboxAvant = await db.outbox.count();
    await appliquerDistant('parametres', 'parametres', { ...distant, nomPoste: 'Pirate', verrouillage: null });
    const p = await db.parametres.get('parametres');
    expect(p).toMatchObject({ nomPoste: 'Téléphone', toleranceEcartCentimes: 3, fraisDansBalance: { WU: 'frais' }, modifieLe: distant.modifieLe });
    expect(p?.verrouillage).toEqual(parametresParDefaut().verrouillage);
    expect(await db.outbox.count()).toBe(outboxAvant);
  });

  it('audit : ajouté s’il est absent, jamais remplacé', async () => {
    const entree = { id: 'a-1', horodatage: '2026-12-01T10:00:00.000Z', poste: 'PC', action: 'creation', entite: 'operation', resume: 'Création' };
    await appliquerDistant('audit', 'a-1', entree);
    await appliquerDistant('audit', 'a-1', { ...entree, resume: 'Réécrit' });
    expect((await db.audit.get('a-1'))?.resume).toBe('Création');
  });

  it('justificatif : contenu exigé et de la taille annoncée', async () => {
    const meta = { id: 'pj-1', nom: 'scan.png', typeMime: 'image/png', tailleOctets: 3, creeLe: '2026-12-01T10:00:00.000Z', morceaux: 1 };
    await expect(appliquerDistant('piecesJointes', 'pj-1', meta)).rejects.toBeInstanceOf(ErreurDonneeDistante);
    await expect(appliquerDistant('piecesJointes', 'pj-1', meta, new Blob([new Uint8Array(4)]))).rejects.toBeInstanceOf(ErreurDonneeDistante);
    await expect(appliquerDistant('piecesJointes', 'pj-1', { ...meta, morceaux: 2 }, new Blob([new Uint8Array([1, 2, 3])]))).rejects.toBeInstanceOf(
      ErreurDonneeDistante,
    );
    await appliquerDistant('piecesJointes', 'pj-1', meta, new Blob([new Uint8Array([1, 2, 3])]));
    const pj = await db.piecesJointes.get('pj-1');
    expect(pj?.contenu.type).toBe('image/png');
    expect(Array.from(new Uint8Array(await pj!.contenu.arrayBuffer()))).toEqual([1, 2, 3]);
  });
});

describe('remplissage de l’outbox', () => {
  it('remplirOutboxComplete : une entrée par enregistrement de chaque table synchronisée', async () => {
    const op = await creerOperation(saisie);
    const pj = await ajouterPieceJointe(new Blob(['x'], { type: 'image/png' }), 'recu.png');
    const profil = await creerProfil({
      nom: 'Profil',
      operateur: 'WU',
      encodage: 'auto',
      separateur: 'auto',
      lignesAIgnorer: 0,
      aEntete: true,
      mapping: {},
      formatDate: 'dd/MM/yyyy',
      separateurDecimal: 'auto',
      valeursType: { ENVOI: [], RECEPTION: [] },
      typeSelonSigne: false,
      valeursParDefaut: {},
      version: 1,
    });
    await db.journees.put(fabriquerJournee({ jour: '2026-11-20' }));
    await mettreAJourParametres({ nomPoste: 'PC' });
    await db.outbox.clear();

    await remplirOutboxComplete();
    const entrees = await db.outbox.toArray();
    const cles = entrees.map((e) => `${e.entite}/${e.entiteId}`).sort();
    const audits = await db.audit.toArray();
    expect(cles).toEqual(
      [
        `operation/${op.id}`,
        `piece_jointe/${pj.id}`,
        `profil_import/${profil.id}`,
        'journee/2026-11-20',
        'parametres/parametres',
        ...audits.map((a) => `audit/${a.id}`),
      ].sort(),
    );
    expect(entrees.every((e) => e.action === 'upsert')).toBe(true);

    await db.outbox.clear();
    await remplirOutboxAudit();
    expect((await db.outbox.toArray()).map((e) => `${e.entite}/${e.entiteId}`).sort()).toEqual(audits.map((a) => `audit/${a.id}`).sort());
  });
});
