// @vitest-environment node
/**
 * Moteur de synchronisation : deux « appareils » (A et B) simulés sur l'unique base Dexie, contre
 * un même serveur de test en mémoire (PGlite + routeur réel).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detecterAlertes } from '@/domaine/alertes';
import { TAILLE_MORCEAU_PIECE } from '@/domaine/synchro';
import type { SaisieOperation } from '@/domaine/schemas';
import { versBase64, octetsAleatoires } from '@/securite/base64';
import { deriverClesCompte, emballerCleDonnees, genererCleDonnees, genererCodeSecours } from '@/securite/clesSynchro';
import { dechiffrerEnregistrement } from '@/securite/paquetSynchro';
import { creerAppareils } from '@/test/appareils';
import { creerServeurDeTest, type ServeurDeTest } from '@/test/serveurSynchro';
import { db, viderBase } from '../db';
import { cloturerJournee, saisirConstatee } from '../journees';
import { creerOperation, modifierOperation, purgerOperation, supprimerOperation } from '../operations';
import { lireParametres, mettreAJourParametres } from '../parametres';
import { ajouterPieceJointe } from '../piecesJointes';
import { ErreurApi, ErreurReseau, type ClientApi } from './client';
import { enregistrerCleDonnees, lireCleDonnees, lireEtatSynchro, modifierEtatSynchro, oublierSynchroLocale } from './etat';
import { ErreurGenerationPerimee, ErreurRaccordementRequis, synchroniser } from './moteur';

let serveur: ServeurDeTest;
let appareils: ReturnType<typeof creerAppareils>;

beforeEach(async () => {
  await viderBase();
  await oublierSynchroLocale();
  serveur = await creerServeurDeTest();
  appareils = creerAppareils();
});

afterEach(async () => {
  await serveur.fermer();
});

const saisie = (partiel: Partial<SaisieOperation> = {}): SaisieOperation => ({
  dateHeure: '2026-11-20T10:00:00.000Z',
  operateur: 'WU',
  type: 'ENVOI',
  montantCentimes: 10_000,
  ...partiel,
});

const pause = (ms = 5) => new Promise((r) => setTimeout(r, ms));

/** Compte créé depuis A, B connecté ; l'appareil A est actif au retour. */
async function deuxAppareils(): Promise<{ a: ClientApi; b: ClientApi }> {
  const sel = octetsAleatoires(16);
  const { cleConnexion, cleEmballage } = await deriverClesCompte('mot de passe de test', sel, 1000);
  const brute = genererCleDonnees();
  await appareils.activer('A');
  const a = serveur.nouveauClient();
  const repA = await a.creerCompte({
    codeInscription: serveur.codeInscription,
    sel: versBase64(sel),
    iterations: 1000,
    cleConnexion,
    cleDonneesEmballee: await emballerCleDonnees(brute, cleEmballage),
    codeSecours: genererCodeSecours(),
    nomAppareil: 'A',
  });
  await enregistrerCleDonnees(brute);
  await modifierEtatSynchro({ actif: true, generation: repA.generation, appareilId: repA.appareilId, raccordement: 'fait' });
  await mettreAJourParametres({ nomPoste: 'Appareil A' });

  await appareils.activer('B');
  const b = serveur.nouveauClient();
  const repB = await b.connexion({ cleConnexion, nomAppareil: 'B' });
  await enregistrerCleDonnees(brute);
  await modifierEtatSynchro({ actif: true, generation: repB.generation, appareilId: repB.appareilId, raccordement: 'fait' });

  await appareils.activer('A');
  return { a, b };
}

async function sur(nom: 'A' | 'B', client: ClientApi) {
  await appareils.activer(nom);
  return synchroniser({ client });
}

async function revServeur(id: string): Promise<number> {
  const [l] = await serveur.base.requete<{ rev: string | number }>('SELECT rev FROM enregistrements WHERE id = $1', [id]);
  return Number(l?.rev);
}

async function auditsConflit() {
  return (await db.audit.toArray()).filter((e) => e.action === 'conflit_synchro');
}

/** Octets déterministes (getRandomValues est limité à 64 Kio par appel). */
function octetsMotif(taille: number, graine = 7): Uint8Array<ArrayBuffer> {
  const o = new Uint8Array(taille);
  for (let i = 0; i < taille; i += 1) o[i] = (i * 31 + graine) % 251;
  return o;
}

describe('synchroniser', () => {
  it('une opération créée sur A apparaît sur B après synchroniser() des deux côtés', async () => {
    const { a, b } = await deuxAppareils();
    const op = await creerOperation(saisie());
    const ra = await synchroniser({ client: a });
    expect(ra.envoyes).toBeGreaterThanOrEqual(2);
    expect(await db.outbox.count()).toBe(0);

    const rb = await sur('B', b);
    expect(await db.operations.get(op.id)).toEqual(op);
    expect(rb.recus).toBeGreaterThanOrEqual(2);
    expect((await db.audit.toArray()).some((e) => e.entiteId === op.id && e.action === 'creation')).toBe(true);
    const etat = await lireEtatSynchro();
    expect(etat.derniereSynchroLe).not.toBeNull();
    expect(etat.curseur).toBeGreaterThan(0);
    expect(etat.derniereErreur).toBeNull();
  });

  it('suppression propagée (pierre tombale)', async () => {
    const { a, b } = await deuxAppareils();
    const op = await creerOperation(saisie());
    await synchroniser({ client: a });
    await sur('B', b);
    expect(await db.operations.get(op.id)).toBeDefined();

    await appareils.activer('A');
    await supprimerOperation(op.id);
    await purgerOperation(op.id);
    await synchroniser({ client: a });
    const [ligne] = await serveur.base.requete<{ supprime: boolean }>('SELECT supprime FROM enregistrements WHERE id = $1', [op.id]);
    expect(ligne?.supprime).toBe(true);

    await sur('B', b);
    expect(await db.operations.get(op.id)).toBeUndefined();
    expect(await db.outbox.count()).toBe(0);
  });

  it('A et B modifient la même opération hors ligne : la plus récente gagne, audit conflit_synchro sur l’appareil perdant', async () => {
    const { a, b } = await deuxAppareils();
    const op = await creerOperation(saisie());
    await synchroniser({ client: a });
    await sur('B', b);

    await modifierOperation(op.id, { montantCentimes: 20_000 }); // B, plus ancienne
    await pause();
    await appareils.activer('A');
    await modifierOperation(op.id, { montantCentimes: 30_000 }); // A, plus récente
    await synchroniser({ client: a });

    const rb = await sur('B', b);
    expect(rb.conflits).toBe(1);
    expect((await db.operations.get(op.id))?.montantCentimes).toBe(30_000);
    const [conflit] = await auditsConflit();
    expect(conflit).toMatchObject({ entite: 'operation', entiteId: op.id, avant: { montantCentimes: 20_000 }, apres: { montantCentimes: 30_000 } });
    expect(await db.outbox.count()).toBe(0);

    await sur('A', a);
    expect((await db.operations.get(op.id))?.montantCentimes).toBe(30_000);
    expect((await auditsConflit()).map((e) => e.id)).toEqual([conflit!.id]);
  });

  it('la version locale plus récente gagne et repart vers le serveur', async () => {
    const { a, b } = await deuxAppareils();
    const op = await creerOperation(saisie());
    await synchroniser({ client: a });
    await sur('B', b);

    await appareils.activer('A');
    await modifierOperation(op.id, { montantCentimes: 20_000 }); // A, plus ancienne
    await pause();
    await appareils.activer('B');
    await modifierOperation(op.id, { montantCentimes: 30_000 }); // B, plus récente
    await sur('A', a);

    const rb = await sur('B', b);
    expect(rb.conflits).toBe(1);
    expect((await db.operations.get(op.id))?.montantCentimes).toBe(30_000);
    expect(await auditsConflit()).toHaveLength(1);
    expect(await db.outbox.count()).toBe(0);

    await sur('A', a);
    expect((await db.operations.get(op.id))?.montantCentimes).toBe(30_000);
    expect(await auditsConflit()).toHaveLength(1);
    expect(await db.outbox.count()).toBe(0);
  });

  it('même jour clôturé sur A, constatée saisie sur B : aucun événement perdu', async () => {
    const { a, b } = await deuxAppareils();
    await appareils.activer('B');
    await saisirConstatee('2026-11-20', { WU: 12_345 });
    await pause();
    await appareils.activer('A');
    await cloturerJournee('2026-11-20');
    await synchroniser({ client: a });

    const rb = await sur('B', b);
    expect(rb.conflits).toBe(1);
    const surB = await db.journees.get('2026-11-20');
    expect(surB?.historique.map((e) => e.action)).toEqual(['saisie_constatee', 'cloture']);
    expect(surB?.statut).toBe('cloturee');
    expect(await auditsConflit()).toHaveLength(1);
    expect(await db.outbox.count()).toBe(0);

    await sur('A', a);
    expect(await db.journees.get('2026-11-20')).toEqual(surB);
  });

  it('paramètres : la règle de calcul suit, le PIN et le nom du poste restent locaux', async () => {
    const { a, b } = await deuxAppareils();
    const pin = { hachage: 'aGFjaGFnZQ==', sel: 'c2Vs', iterations: 1000 };
    await mettreAJourParametres((p) => ({
      fraisDansBalance: { WU: 'frais', RIA: 'aucun', MG: 'aucun' },
      toleranceEcartCentimes: 250,
      verrouillage: { ...p.verrouillage, actif: true, pin },
    }));
    await synchroniser({ client: a });

    await appareils.activer('B');
    await mettreAJourParametres({ nomPoste: 'Téléphone' });
    await synchroniser({ client: b });
    const surB = await lireParametres();
    expect(surB).toMatchObject({ nomPoste: 'Téléphone', toleranceEcartCentimes: 250, fraisDansBalance: { WU: 'frais' } });
    expect(surB.verrouillage.pin).toBeNull();
    expect(await db.outbox.count()).toBe(0);
    expect(await auditsConflit()).toHaveLength(0);

    const [ligne] = await serveur.base.requete<{ contenu: string }>("SELECT contenu FROM enregistrements WHERE tbl = 'parametres'");
    const cle = await lireCleDonnees();
    const contenu = (await dechiffrerEnregistrement(cle!, 'parametres', 'parametres', ligne!.contenu)) as Record<string, unknown>;
    expect(Object.keys(contenu)).not.toContain('nomPoste');
    expect(Object.keys(contenu)).not.toContain('verrouillage');

    await sur('A', a);
    const surA = await lireParametres();
    expect(surA).toMatchObject({ nomPoste: 'Appareil A', toleranceEcartCentimes: 250 });
    expect(surA.verrouillage.pin).toEqual(pin);
  });

  it('justificatif de 2,5 Mo : 3 morceaux, Blob identique sur B', async () => {
    const { a, b } = await deuxAppareils();
    const octets = octetsMotif(Math.round(2.5 * 1024 * 1024));
    const pj = await ajouterPieceJointe(new Blob([octets], { type: 'image/png' }), 'scan.png');
    await synchroniser({ client: a });
    const [n] = await serveur.base.requete<{ n: number }>('SELECT count(*)::int AS n FROM morceaux_pieces WHERE piece_id = $1', [pj.id]);
    expect(n?.n).toBe(3);

    await sur('B', b);
    const surB = await db.piecesJointes.get(pj.id);
    expect(surB).toMatchObject({ nom: 'scan.png', typeMime: 'image/png', tailleOctets: octets.length });
    expect(surB?.contenu.type).toBe('image/png');
    expect(new Uint8Array(await surB!.contenu.arrayBuffer())).toEqual(octets);
  });

  it('écriture locale pendant le push : reste en attente et part au cycle suivant', async () => {
    const { a, b } = await deuxAppareils();
    const premiere = await creerOperation(saisie());
    let pendant: Awaited<ReturnType<typeof creerOperation>> | undefined;
    const clientLent: ClientApi = {
      ...a,
      async push(r) {
        if (!pendant) {
          // Pendant l'envoi : une nouvelle saisie, et une modification de l'opération en cours d'envoi.
          pendant = await creerOperation(saisie({ montantCentimes: 777 }));
          await modifierOperation(premiere.id, { montantCentimes: 888 });
        }
        return a.push(r);
      },
    };
    await synchroniser({ client: clientLent });
    expect(pendant).toBeDefined();
    const restantes = await db.outbox.toArray();
    expect(restantes.some((e) => e.entite === 'operation' && e.entiteId === pendant!.id)).toBe(true);
    expect(restantes.some((e) => e.entite === 'operation' && e.entiteId === premiere.id)).toBe(true);
    expect(await revServeur(pendant!.id)).toBeNaN();

    await synchroniser({ client: a });
    expect(await db.outbox.count()).toBe(0);
    await sur('B', b);
    expect((await db.operations.get(pendant!.id))?.montantCentimes).toBe(777);
    expect((await db.operations.get(premiere.id))?.montantCentimes).toBe(888);
    expect(await auditsConflit()).toHaveLength(0);
  });

  it('réseau coupé au téléchargement d’un justificatif : curseur avant la pièce, reprise complète au cycle suivant', async () => {
    const { a, b } = await deuxAppareils();
    const avant = await creerOperation(saisie());
    const octets = octetsMotif(TAILLE_MORCEAU_PIECE + 500_000, 3);
    const pj = await ajouterPieceJointe(new Blob([octets], { type: 'application/pdf' }), 'releve.pdf');
    const apres = await creerOperation(saisie({ montantCentimes: 5_000 }));
    await synchroniser({ client: a });
    expect(await revServeur(avant.id)).toBeLessThan(await revServeur(pj.id));
    expect(await revServeur(pj.id)).toBeLessThan(await revServeur(apres.id));

    await appareils.activer('B');
    const coupe: ClientApi = {
      ...b,
      async lireMorceau(id, indice) {
        if (indice === 1) throw new ErreurReseau();
        return b.lireMorceau(id, indice);
      },
    };
    await expect(synchroniser({ client: coupe })).rejects.toBeInstanceOf(ErreurReseau);
    const etat = await lireEtatSynchro();
    expect(etat.curseur).toBe(await revServeur(avant.id));
    expect(etat.derniereErreur).toBeNull();
    expect(await db.operations.get(avant.id)).toBeDefined();
    expect(await db.piecesJointes.get(pj.id)).toBeUndefined();
    expect(await db.operations.get(apres.id)).toBeUndefined();

    await synchroniser({ client: b });
    const surB = await db.piecesJointes.get(pj.id);
    expect(new Uint8Array(await surB!.contenu.arrayBuffer())).toEqual(octets);
    expect(await db.operations.get(apres.id)).toBeDefined();
    expect(await db.outbox.count()).toBe(0);
  });

  it('session révoquée : ErreurApi non_connecte, outbox intacte, derniereErreur = non_connecte', async () => {
    const { a, b } = await deuxAppareils();
    const idB = (await a.appareils()).find((x) => !x.courant)!.id;
    await a.revoquerAppareil(idB);

    await appareils.activer('B');
    await creerOperation(saisie());
    const outbox = await db.outbox.toArray();
    const erreur = await synchroniser({ client: b }).catch((e: unknown) => e);
    expect(erreur).toBeInstanceOf(ErreurApi);
    expect(erreur).toMatchObject({ statut: 401, code: 'non_connecte' });
    expect(await db.outbox.toArray()).toEqual(outbox);
    expect((await lireEtatSynchro()).derniereErreur).toBe('non_connecte');
  });

  it('contenu illisible côté serveur : enregistrement ignoré, les autres appliqués, ignores = 1', async () => {
    const { a, b } = await deuxAppareils();
    const abimee = await creerOperation(saisie());
    const saine = await creerOperation(saisie({ montantCentimes: 4_200 }));
    await synchroniser({ client: a });
    await serveur.base.requete("UPDATE enregistrements SET contenu = 'xx' WHERE id = $1", [abimee.id]);

    const rb = await sur('B', b);
    expect(rb.ignores).toBe(1);
    expect(await db.operations.get(abimee.id)).toBeUndefined();
    expect(await db.operations.get(saine.id)).toBeDefined();
    const etat = await lireEtatSynchro();
    expect(etat.ignores).toBe(1);
    const [max] = await serveur.base.requete<{ m: string | number }>('SELECT max(rev) AS m FROM enregistrements');
    expect(etat.curseur).toBe(Number(max?.m));

    // Le cycle suivant ne repasse pas sur l'enregistrement ignoré.
    expect((await synchroniser({ client: b })).ignores).toBe(0);
  });

  it('génération changée ailleurs → ErreurGenerationPerimee et raccordement = generation', async () => {
    const { a, b } = await deuxAppareils();
    await a.restaurationCompte(1);
    await appareils.activer('B');
    await creerOperation(saisie());
    await expect(synchroniser({ client: b })).rejects.toBeInstanceOf(ErreurGenerationPerimee);
    expect((await lireEtatSynchro()).raccordement).toBe('generation');
    expect(await db.outbox.count()).toBeGreaterThan(0);
    await expect(synchroniser({ client: b })).rejects.toBeInstanceOf(ErreurRaccordementRequis);
  });

  it('aucune écriture d’outbox pour les données reçues (pas d’écho)', async () => {
    const { a, b } = await deuxAppareils();
    const op = await creerOperation(saisie());
    await cloturerJournee('2026-11-19');
    await synchroniser({ client: a });
    const auditsA = (await db.audit.toArray()).map((e) => e.id).sort();

    const rb = await sur('B', b);
    expect(rb.conflits).toBe(0);
    expect(await db.outbox.count()).toBe(0);
    expect((await db.audit.toArray()).map((e) => e.id).sort()).toEqual(auditsA);

    // A modifie après envoi : son propre envoi, relu au pull suivant, n'est pas un conflit.
    await appareils.activer('A');
    await modifierOperation(op.id, { commentaire: 'corrigé' });
    await creerOperation(saisie({ dateHeure: '2026-11-25T10:00:00.000Z' }));
    const ra = await synchroniser({ client: a });
    expect(ra.conflits).toBe(0);
    expect(await auditsConflit()).toHaveLength(0);
    expect(await db.outbox.count()).toBe(0);
  });

  it('opération reçue sur un jour clôturé localement : montants figés inchangés, alerte cloture_modifiee présente (D-19)', async () => {
    const { a, b } = await deuxAppareils();
    await appareils.activer('B');
    const op = await creerOperation(saisie({ montantCentimes: 50_000 }));
    await synchroniser({ client: b });

    await appareils.activer('A');
    const cloturee = await cloturerJournee('2026-11-20');
    await synchroniser({ client: a });
    expect(await db.operations.get(op.id)).toBeDefined();
    const journee = await db.journees.get('2026-11-20');
    expect(journee?.statut).toBe('cloturee');
    expect(journee?.figee).toEqual(cloturee.figee);
    const alertes = detecterAlertes({
      maintenant: new Date(),
      parametres: await lireParametres(),
      operations: await db.operations.toArray(),
      depots: await db.depots.toArray(),
      journees: await db.journees.toArray(),
      lotsImport: await db.importLots.toArray(),
    });
    expect(alertes.some((x) => x.type === 'cloture_modifiee' && x.entiteIds?.includes('2026-11-20'))).toBe(true);
  });

  it('progression appelée avec des compteurs croissants', async () => {
    const { a, b } = await deuxAppareils();
    for (let i = 0; i < 260; i += 1) await creerOperation(saisie({ montantCentimes: 100 + i }));
    const envois: { recus: number; envoyes: number }[] = [];
    const ra = await synchroniser({ client: a, progression: (p) => envois.push({ ...p }) });
    expect(envois.length).toBeGreaterThanOrEqual(2);
    expect(envois.at(-1)).toEqual({ recus: ra.recus, envoyes: ra.envoyes });

    await appareils.activer('B');
    const receptions: { recus: number; envoyes: number }[] = [];
    const rb = await synchroniser({ client: b, progression: (p) => receptions.push({ ...p }) });
    expect(receptions.length).toBeGreaterThanOrEqual(2);
    expect(receptions.at(-1)?.recus).toBe(rb.recus);
    expect(await db.operations.count()).toBe(260);

    for (const liste of [envois, receptions]) {
      for (let i = 1; i < liste.length; i += 1) {
        expect(liste[i]!.recus).toBeGreaterThanOrEqual(liste[i - 1]!.recus);
        expect(liste[i]!.envoyes).toBeGreaterThanOrEqual(liste[i - 1]!.envoyes);
      }
    }
  });

  it('pré-conditions : synchro non activée, raccordement à choisir', async () => {
    const client = serveur.nouveauClient();
    await expect(synchroniser({ client })).rejects.toThrow(/non activée/);
    await modifierEtatSynchro({ actif: true, generation: 1, raccordement: 'premier' });
    await expect(synchroniser({ client })).rejects.toBeInstanceOf(ErreurRaccordementRequis);
  });
});
