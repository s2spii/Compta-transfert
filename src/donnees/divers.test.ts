// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { ProfilImport } from '@/domaine/types';
import { journaliser, journaliserExport, historiqueEntite, listerAudit } from './audit';
import { db, viderBase } from './db';
import { ErreurEtatInvalide, ErreurValidation, messageErreur } from './erreurs';
import { creerOperation } from './operations';
import { lireParametres, mettreAJourParametres } from './parametres';
import { creerProfil, listerProfils, modifierProfil, obtenirProfil, supprimerProfil } from './profilsImport';

beforeEach(async () => {
  await viderBase();
});

describe('paramètres', () => {
  it('lit les défauts D-06 sur une base vide', async () => {
    const p = await lireParametres();
    expect(p).toMatchObject({ nomPoste: 'Caisse 1', toleranceEcartCentimes: 100, version: 0 });
  });

  it('met à jour avec validation, audit (sans secret) et version', async () => {
    const p = await mettreAJourParametres({
      toleranceEcartCentimes: 250,
      verrouillage: { actif: true, delaiInactiviteMinutes: 5, pin: { hachage: 'SECRET', sel: 'SEL', iterations: 310_000 }, tentativesEchouees: 0, bloqueJusquA: null },
    });
    expect(p).toMatchObject({ toleranceEcartCentimes: 250, version: 1 });
    expect((await lireParametres()).verrouillage.pin?.hachage).toBe('SECRET');
    const [audit] = await db.audit.toArray();
    expect(audit).toMatchObject({ action: 'parametres', entite: 'parametres' });
    expect(JSON.stringify(audit)).not.toContain('SECRET');
    await expect(mettreAJourParametres({ nomPoste: '  ' })).rejects.toBeInstanceOf(ErreurValidation);
  });

  it('accepte une action d’audit personnalisée', async () => {
    await mettreAJourParametres({ derniereSauvegardeLe: '2026-12-01T10:00:00.000Z' }, { action: 'sauvegarde', resume: 'Sauvegarde ZIP exportée' });
    const [audit] = await db.audit.toArray();
    expect(audit).toMatchObject({ action: 'sauvegarde', resume: 'Sauvegarde ZIP exportée' });
  });
});

describe('audit', () => {
  it('journalise les exports et filtre / pagine du plus récent au plus ancien', async () => {
    const op = await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'RIA', type: 'ENVOI', montantCentimes: 100 });
    await journaliserExport({ format: 'csv', objet: 'opérations du 30/11/2026', nombreLignes: 12 });
    await journaliser({ action: 'verrouillage', entite: 'systeme', resume: 'Verrouillage manuel' });

    const tout = await listerAudit();
    expect(tout.total).toBe(3);
    expect(tout.elements.map((e) => e.action)).toEqual(['verrouillage', 'export', 'creation']);
    expect(tout.elements[1]!.resume).toBe('Export CSV : opérations du 30/11/2026 (12 lignes)');

    expect((await listerAudit({ actions: ['export'] })).total).toBe(1);
    expect((await listerAudit({ entites: ['operation'] })).total).toBe(1);
    expect((await listerAudit({ texte: 'verrouillage MANUEL' })).total).toBe(1);
    expect((await listerAudit({}, { offset: 1, limite: 1 })).elements.map((e) => e.action)).toEqual(['export']);
    const aujourdhui = new Date();
    const jour = `${aujourdhui.getFullYear()}-${String(aujourdhui.getMonth() + 1).padStart(2, '0')}-${String(aujourdhui.getDate()).padStart(2, '0')}`;
    expect((await listerAudit({ debut: jour, fin: jour })).total).toBe(3);
    expect((await listerAudit({ fin: '2000-01-01' })).total).toBe(0);
    expect(await historiqueEntite('operation', op.id)).toHaveLength(1);
  });

  it('filtre par poste dans la requête (sans accents ni casse), combinable au texte et paginé', async () => {
    await journaliser({ action: 'verrouillage', entite: 'systeme', resume: 'Verrouillage manuel' });
    await mettreAJourParametres({ nomPoste: 'Comptoir épicerie' });
    await journaliser({ action: 'verrouillage', entite: 'systeme', resume: 'Verrouillage manuel' });
    await journaliser({ action: 'export', entite: 'systeme', resume: 'Export CSV' });

    // 4 entrées : 1 sur « Caisse 1 », 3 sur « Comptoir épicerie » (le renommage est tracé sous le nouveau nom).
    expect((await listerAudit({ poste: 'COMPTOIR EPICERIE' })).total).toBe(3);
    expect((await listerAudit({ poste: 'caisse' })).total).toBe(1);
    expect((await listerAudit({ poste: 'comptoir', texte: 'verrouillage' })).total).toBe(1);
    // Le poste ne cherche que dans le poste, pas dans le résumé.
    expect((await listerAudit({ poste: 'manuel' })).total).toBe(0);
    const page = await listerAudit({ poste: 'comptoir' }, { offset: 1, limite: 1 });
    expect(page.total).toBe(3);
    expect(page.elements.map((e) => e.action)).toEqual(['verrouillage']);
  });
});

describe('profils d’import', () => {
  const profil: Omit<ProfilImport, 'id' | 'creeLe' | 'modifieLe'> = {
    nom: 'RIA standard',
    operateur: 'RIA',
    encodage: 'auto',
    separateur: ';',
    lignesAIgnorer: 0,
    aEntete: true,
    mapping: { date: 'Date', montant: 'Montant' },
    formatDate: 'dd/MM/yyyy',
    separateurDecimal: ',',
    valeursType: { ENVOI: ['Envoi'], RECEPTION: ['Paiement'] },
    typeSelonSigne: false,
    valeursParDefaut: {},
    version: 1,
  };

  it('CRUD avec audit, validation et protection des profils prédéfinis', async () => {
    const cree = await creerProfil(profil);
    expect(cree.id).toBeDefined();
    expect(await obtenirProfil(cree.id)).toEqual(cree);
    const modifie = await modifierProfil(cree.id, { nom: 'RIA (agence)' });
    expect(modifie.nom).toBe('RIA (agence)');
    await expect(modifierProfil(cree.id, { nom: '' })).rejects.toBeInstanceOf(ErreurValidation);
    const predefini = await creerProfil({ ...profil, nom: 'Gabarit', predefini: true }, { id: 'predefini-ria' });
    expect(predefini.id).toBe('predefini-ria');
    await expect(supprimerProfil('predefini-ria')).rejects.toBeInstanceOf(ErreurEtatInvalide);
    expect((await listerProfils()).map((p) => p.nom)).toEqual(['Gabarit', 'RIA (agence)']);
    await supprimerProfil(cree.id);
    expect(await obtenirProfil(cree.id)).toBeUndefined();
    expect((await db.audit.toArray()).map((a) => `${a.entite}:${a.action}`)).toEqual([
      'profil_import:creation',
      'profil_import:modification',
      'profil_import:creation',
      'profil_import:suppression',
    ]);
  });
});

describe('messageErreur', () => {
  it('renvoie le message des erreurs métier et un message générique sinon', () => {
    expect(messageErreur(new ErreurEtatInvalide('Action impossible'))).toBe('Action impossible');
    expect(messageErreur(new Error('stack technique'))).toMatch(/erreur inattendue/);
    const quota = new Error('x');
    quota.name = 'QuotaExceededError';
    expect(messageErreur(quota)).toMatch(/Espace de stockage/);
    expect(new ErreurValidation([{ chemin: 'montant', message: 'Invalide' }]).parChamp()).toEqual({ montant: 'Invalide' });
  });
});
