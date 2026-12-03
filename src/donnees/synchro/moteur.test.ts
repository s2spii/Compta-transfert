// @vitest-environment node
/**
 * Moteur de synchronisation : deux « appareils » (A et B) simulés sur l'unique base Dexie, contre
 * un même serveur de test en mémoire (PGlite + routeur réel).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detecterAlertes } from '@/domaine/alertes';
import { TAILLE_MORCEAU_PIECE, type TableSynchro } from '@/domaine/synchro';
import type { SaisieOperation } from '@/domaine/schemas';
import { versBase64, octetsAleatoires } from '@/securite/base64';
import { deriverClesCompte, emballerCleDonnees, genererCleDonnees, genererCodeSecours } from '@/securite/clesSynchro';
import { chiffrerEnregistrement, dechiffrerEnregistrement } from '@/securite/paquetSynchro';
import { creerAppareils } from '@/test/appareils';
import { creerServeurDeTest, type ServeurDeTest } from '@/test/serveurSynchro';
import { db, viderBase } from '../db';
import { cloturerJournee, saisirConstatee } from '../journees';
import { creerOperation, modifierOperation, purgerOperation, supprimerOperation } from '../operations';
import { lireParametres, mettreAJourParametres } from '../parametres';
import { ajouterPieceJointe, supprimerPieceJointe } from '../piecesJointes';
import { ErreurApi, ErreurReseau, type ClientApi } from './client';
import { cleRevision, enregistrerCleDonnees, lireCleDonnees, lireEtatSynchro, modifierEtatSynchro, oublierSynchroLocale } from './etat';
import { ERREUR_DONNEE_DISTANTE_INVALIDE, ErreurGenerationPerimee, ErreurRaccordementRequis, synchroniser } from './moteur';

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

/** Réécrit un enregistrement sur le serveur (nouvelle rev), comme le ferait un autre appareil. */
async function ecrireSurServeur(table: TableSynchro, id: string, valeur: unknown, supprime = false): Promise<string> {
  const contenu = await chiffrerEnregistrement((await lireCleDonnees())!, table, id, valeur);
  await serveur.base.requete("UPDATE enregistrements SET contenu = $1, supprime = $2, rev = nextval('revisions') WHERE tbl = $3 AND id = $4", [
    contenu,
    supprime,
    table,
    id,
  ]);
  return contenu;
}

async function lireSurServeur(table: TableSynchro, id: string): Promise<{ contenu: string; supprime: boolean; valeur: Record<string, unknown> }> {
  const [l] = await serveur.base.requete<{ contenu: string; supprime: boolean }>('SELECT contenu, supprime FROM enregistrements WHERE tbl = $1 AND id = $2', [table, id]);
  const valeur = (await dechiffrerEnregistrement((await lireCleDonnees())!, table, id, l!.contenu)) as Record<string, unknown>;
  return { contenu: l!.contenu, supprime: l!.supprime, valeur };
}

async function entreesEnAttente(entite: string, id: string): Promise<number> {
  return (await db.outbox.toArray()).filter((e) => e.entite === entite && e.entiteId === id).length;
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
    await a.restaurationCompte(1, 'r-1');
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

describe('version serveur illisible (applications de versions différentes)', () => {
  /** Ce qu'écrirait un appareil à jour : un opérateur que la version de B ne connaît pas encore. */
  const formatFutur = (op: Awaited<ReturnType<typeof creerOperation>>) => ({ ...op, operateur: 'NOUVEL_OPERATEUR', version: op.version + 1 });

  it('jamais écrasée au push : modification locale en attente, erreur signalée, le reste passe', async () => {
    const { a, b } = await deuxAppareils();
    const x = await creerOperation(saisie());
    await synchroniser({ client: a });
    await sur('B', b);
    const revConnue = await revServeur(x.id);

    // A (application plus récente) réécrit X ; B le saute, faute de pouvoir le lire.
    const contenuA = await ecrireSurServeur('operations', x.id, formatFutur(x));
    const revA = await revServeur(x.id);
    expect((await synchroniser({ client: b })).ignores).toBe(1);

    // B modifie X avec sa révision périmée : le push rencontre la version illisible.
    await modifierOperation(x.id, { montantCentimes: 99_000 });
    const y = await creerOperation(saisie({ montantCentimes: 1_234 }));
    for (let cycle = 0; cycle < 2; cycle += 1) {
      const r = await synchroniser({ client: b });
      expect(r.ignores).toBe(0);
      expect((await lireSurServeur('operations', x.id)).contenu).toBe(contenuA);
      expect(await revServeur(x.id)).toBe(revA);
      expect(await entreesEnAttente('operation', x.id)).toBeGreaterThan(0);
      expect((await db.revisionsSynchro.get(cleRevision('operations', x.id)))?.rev).toBe(revConnue);
      expect((await lireEtatSynchro()).derniereErreur).toBe(ERREUR_DONNEE_DISTANTE_INVALIDE);
      expect((await db.operations.get(x.id))?.montantCentimes).toBe(99_000);
    }
    expect(await revServeur(y.id)).toBeGreaterThan(0);
    expect(await entreesEnAttente('operation', y.id)).toBe(0);
  });

  it('reçue alors qu’une modification locale attend : rien n’est envoyé ; l’erreur s’efface une fois le conflit lisible', async () => {
    const { a, b } = await deuxAppareils();
    const x = await creerOperation(saisie());
    await synchroniser({ client: a });
    await sur('B', b);
    await modifierOperation(x.id, { montantCentimes: 55_000 });
    const contenuA = await ecrireSurServeur('operations', x.id, formatFutur(x));

    const r = await synchroniser({ client: b });
    expect(r.ignores).toBe(0);
    expect(r.envoyes).toBeGreaterThan(0); // l'audit de la modification part, pas l'opération
    expect((await lireSurServeur('operations', x.id)).contenu).toBe(contenuA);
    expect(await entreesEnAttente('operation', x.id)).toBeGreaterThan(0);
    const etat = await lireEtatSynchro();
    expect(etat.derniereErreur).toBe(ERREUR_DONNEE_DISTANTE_INVALIDE);
    expect(etat.ignores).toBe(0);

    // L'autre appareil réécrit X dans un format lisible, plus ancien que la modification de B.
    await ecrireSurServeur('operations', x.id, { ...x, montantCentimes: 11_000, version: 2 });
    const r2 = await synchroniser({ client: b });
    expect(r2.conflits).toBe(1);
    expect((await lireSurServeur('operations', x.id)).valeur.montantCentimes).toBe(55_000);
    expect(await db.outbox.count()).toBe(0);
    expect((await lireEtatSynchro()).derniereErreur).toBeNull();
  });
});

describe('conflits et cas limites', () => {
  it('conflit au push : la version locale plus récente repart, la journée est fusionnée', async () => {
    const { a, b } = await deuxAppareils();
    const x = await creerOperation(saisie());
    await synchroniser({ client: a });
    await sur('B', b);

    await saisirConstatee('2026-11-19', { WU: 4_200 }); // B, la plus ancienne
    await pause();
    await appareils.activer('A');
    const xA = await modifierOperation(x.id, { montantCentimes: 20_000 });
    const jA = await cloturerJournee('2026-11-19');
    await pause();
    await appareils.activer('B');
    await modifierOperation(x.id, { montantCentimes: 30_000 }); // B, la plus récente

    // A envoie ses versions entre le pull et le push de B.
    const cle = (await lireCleDonnees())!;
    const revX = await revServeur(x.id);
    let envoyeParA = false;
    const clientB: ClientApi = {
      ...b,
      async pull(depuis, generation) {
        const page = await b.pull(depuis, generation);
        if (page.termine && !envoyeParA) {
          envoyeParA = true;
          const rep = await a.push({
            generation,
            changements: [
              { table: 'operations', id: x.id, revBase: revX, supprime: false, contenu: await chiffrerEnregistrement(cle, 'operations', x.id, xA) },
              { table: 'journees', id: '2026-11-19', revBase: 0, supprime: false, contenu: await chiffrerEnregistrement(cle, 'journees', '2026-11-19', jA) },
            ],
          });
          expect(rep.resultats.every((res) => res.statut === 'accepte')).toBe(true);
        }
        return page;
      },
    };
    const r = await synchroniser({ client: clientB });
    expect(envoyeParA).toBe(true);
    expect(r.conflits).toBe(2);
    const conflits = await auditsConflit();
    expect(conflits.map((e) => e.entite).sort()).toEqual(['journee', 'operation']);
    // Seuls restent les audits des conflits, écrits pendant le push : ils partent au cycle suivant.
    expect((await db.outbox.toArray()).map((e) => `${e.entite}/${e.entiteId}`).sort()).toEqual(conflits.map((e) => `audit/${e.id}`).sort());
    expect((await lireSurServeur('operations', x.id)).valeur.montantCentimes).toBe(30_000);
    const jServeur = (await lireSurServeur('journees', '2026-11-19')).valeur;
    expect(jServeur.statut).toBe('cloturee');
    expect((jServeur.historique as { action: string }[]).map((e) => e.action)).toEqual(['saisie_constatee', 'cloture']);
    const jB = await db.journees.get('2026-11-19');

    // A rattrape : mêmes données des deux côtés.
    await sur('A', a);
    await sur('B', b);
    const surB = { x: await db.operations.get(x.id), j: await db.journees.get('2026-11-19') };
    await sur('A', a);
    expect(await db.operations.get(x.id)).toEqual(surB.x);
    expect(await db.journees.get('2026-11-19')).toEqual(surB.j);
    expect(surB.x?.montantCentimes).toBe(30_000);
    expect(surB.j?.historique.map((e) => e.action)).toEqual(jB?.historique.map((e) => e.action));
    expect(await db.outbox.count()).toBe(0);
  });

  it('suppression locale contre modification distante : la plus récente gagne dans les deux sens', async () => {
    const { a, b } = await deuxAppareils();
    const x1 = await creerOperation(saisie());
    const x2 = await creerOperation(saisie({ montantCentimes: 2_000 }));
    await synchroniser({ client: a });
    await sur('B', b);

    await modifierOperation(x2.id, { montantCentimes: 2_222 }); // B, avant la suppression de X2
    await pause();
    await appareils.activer('A');
    await supprimerOperation(x1.id);
    await purgerOperation(x1.id);
    await pause();
    await supprimerOperation(x2.id);
    await purgerOperation(x2.id);
    await pause();
    await appareils.activer('B');
    await modifierOperation(x1.id, { montantCentimes: 1_111 }); // B, après la suppression de X1
    await synchroniser({ client: b });

    const ra = await sur('A', a);
    expect(ra.conflits).toBe(2);
    expect((await db.operations.get(x1.id))?.montantCentimes).toBe(1_111); // modification plus récente : X1 revient
    expect(await db.operations.get(x2.id)).toBeUndefined(); // suppression plus récente : repart vers le serveur
    expect((await lireSurServeur('operations', x2.id)).supprime).toBe(true);
    expect(await db.outbox.count()).toBe(0);

    await sur('B', b);
    expect((await db.operations.get(x1.id))?.montantCentimes).toBe(1_111);
    expect(await db.operations.get(x2.id)).toBeUndefined();
  });

  it('pierre tombale reçue contre modification locale : la plus récente gagne dans les deux sens', async () => {
    const { a, b } = await deuxAppareils();
    const y1 = await creerOperation(saisie());
    const y2 = await creerOperation(saisie({ montantCentimes: 2_000 }));
    await synchroniser({ client: a });
    await sur('B', b);

    await appareils.activer('A');
    await supprimerOperation(y1.id);
    await purgerOperation(y1.id);
    await pause();
    await appareils.activer('B');
    await modifierOperation(y2.id, { montantCentimes: 2_222 }); // B, avant la suppression de Y2
    await pause();
    await modifierOperation(y1.id, { montantCentimes: 1_111 }); // B, après la suppression de Y1
    await pause();
    await appareils.activer('A');
    await supprimerOperation(y2.id);
    await purgerOperation(y2.id);
    await synchroniser({ client: a });

    const rb = await sur('B', b);
    expect(rb.conflits).toBe(2);
    expect((await db.operations.get(y1.id))?.montantCentimes).toBe(1_111); // gardée et renvoyée
    expect(await db.operations.get(y2.id)).toBeUndefined();
    expect((await lireSurServeur('operations', y1.id)).supprime).toBe(false);
    expect(await db.outbox.count()).toBe(0);

    await sur('A', a);
    expect((await db.operations.get(y1.id))?.montantCentimes).toBe(1_111);
    expect(await db.operations.get(y2.id)).toBeUndefined();
  });

  it('réponse de push perdue : versions identiques au cycle suivant, sans conflit', async () => {
    const { a, b } = await deuxAppareils();
    const op = await creerOperation(saisie());
    const reponsePerdue: ClientApi = {
      ...a,
      async push(r) {
        await a.push(r);
        throw new ErreurReseau();
      },
    };
    await expect(synchroniser({ client: reponsePerdue })).rejects.toBeInstanceOf(ErreurReseau);
    expect(await entreesEnAttente('operation', op.id)).toBeGreaterThan(0);

    const r = await synchroniser({ client: a });
    expect(r.conflits).toBe(0);
    expect(await auditsConflit()).toHaveLength(0);
    expect(await db.outbox.count()).toBe(0);
    expect((await db.revisionsSynchro.get(cleRevision('operations', op.id)))?.rev).toBe(await revServeur(op.id));
    await sur('B', b);
    expect(await db.operations.get(op.id)).toEqual(op);
  });

  it('justificatifs : morceau introuvable ou altéré → ignoré ; déjà présent → pas retéléchargé', async () => {
    const { a, b } = await deuxAppareils();
    const introuvable = await ajouterPieceJointe(new Blob([octetsMotif(2_000, 1)], { type: 'image/png' }), 'a.png');
    const alteree = await ajouterPieceJointe(new Blob([octetsMotif(3_000, 2)], { type: 'image/png' }), 'b.png');
    const presente = await ajouterPieceJointe(new Blob([octetsMotif(4_000, 3)], { type: 'image/png' }), 'c.png');
    const op = await creerOperation(saisie());
    await synchroniser({ client: a });
    await serveur.base.requete('DELETE FROM morceaux_pieces WHERE piece_id = $1', [introuvable.id]);
    await serveur.base.requete('UPDATE morceaux_pieces SET contenu = $1 WHERE piece_id = $2', [new Uint8Array(100), alteree.id]);

    // B a déjà « presente » (même identifiant, même contenu : restaurée depuis la même sauvegarde).
    await appareils.activer('B');
    await db.piecesJointes.put(presente);
    const clientB: ClientApi = {
      ...b,
      async lireMorceau(id, indice) {
        if (id === presente.id) throw new Error('justificatif retéléchargé');
        return b.lireMorceau(id, indice);
      },
    };
    const r = await synchroniser({ client: clientB });
    expect(r.ignores).toBe(2);
    expect(await db.piecesJointes.get(introuvable.id)).toBeUndefined();
    expect(await db.piecesJointes.get(alteree.id)).toBeUndefined();
    expect(new Uint8Array(await (await db.piecesJointes.get(presente.id))!.contenu.arrayBuffer())).toEqual(octetsMotif(4_000, 3));
    expect(await db.operations.get(op.id)).toBeDefined();
  });

  it('réseau coupé en préparant un conflit de push : les envois acceptés sont notés, le reste reprend au cycle suivant', async () => {
    const { a, b } = await deuxAppareils();
    const pj = await ajouterPieceJointe(new Blob([octetsMotif(5_000, 4)], { type: 'image/png' }), 'p.png');
    await synchroniser({ client: a });
    await sur('B', b);
    const revConnue = await revServeur(pj.id);
    await supprimerPieceJointe(pj.id); // B : suppression en attente
    const op = await creerOperation(saisie());

    // A renvoie le justificatif (fusion) entre le pull et le push de B ; B ne peut pas télécharger son contenu.
    const cle = (await lireCleDonnees())!;
    const meta = { id: pj.id, nom: pj.nom, typeMime: pj.typeMime, tailleOctets: pj.tailleOctets, creeLe: pj.creeLe, morceaux: 1 };
    let envoyeParA = false;
    const clientB: ClientApi = {
      ...b,
      async pull(depuis, generation) {
        const page = await b.pull(depuis, generation);
        if (page.termine && !envoyeParA) {
          envoyeParA = true;
          const contenu = await chiffrerEnregistrement(cle, 'piecesJointes', pj.id, meta);
          await a.push({ generation, changements: [{ table: 'piecesJointes', id: pj.id, revBase: revConnue, supprime: false, contenu }] });
        }
        return page;
      },
      lireMorceau: () => Promise.reject(new ErreurReseau()),
    };
    await expect(synchroniser({ client: clientB })).rejects.toBeInstanceOf(ErreurReseau);
    expect(await entreesEnAttente('operation', op.id)).toBe(0);
    expect((await db.revisionsSynchro.get(cleRevision('operations', op.id)))?.rev).toBe(await revServeur(op.id));
    expect(await entreesEnAttente('piece_jointe', pj.id)).toBeGreaterThan(0);
    expect((await lireSurServeur('piecesJointes', pj.id)).supprime).toBe(false);

    // Cycle suivant : la suppression, plus récente que le justificatif, l'emporte et part.
    await synchroniser({ client: b });
    expect((await lireSurServeur('piecesJointes', pj.id)).supprime).toBe(true);
    expect(await db.piecesJointes.get(pj.id)).toBeUndefined();
    expect(await db.outbox.count()).toBe(0);
  });

  it('pierre tombale invalide ou visant le journal d’audit : ignorée', async () => {
    const { a, b } = await deuxAppareils();
    const x = await creerOperation(saisie());
    await synchroniser({ client: a });
    await sur('B', b);
    const audit = (await db.audit.toArray())[0]!;
    await ecrireSurServeur('operations', x.id, { pas: 'une date' }, true);
    await ecrireSurServeur('audit', audit.id, { modifieLe: '2026-12-01T10:00:00.000Z' }, true);

    const r = await synchroniser({ client: b });
    expect(r.ignores).toBe(2);
    expect(await db.operations.get(x.id)).toBeDefined();
    expect(await db.audit.get(audit.id)).toBeDefined();
  });
});
