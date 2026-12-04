// @vitest-environment node
/** Restauration d'une sauvegarde sur un appareil synchronisé : tout le compte revient à la sauvegarde. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaisieOperation } from '@/domaine/schemas';
import { db, viderBase } from '@/donnees/db';
import { ErreurMetier } from '@/donnees/erreurs';
import { creerOperation } from '@/donnees/operations';
import { ErreurApi, ErreurReseau, definirClientApi, type ClientApi } from '@/donnees/synchro/client';
import { choisirRaccordement, connecterAppareil, creerCompteSynchro } from '@/donnees/synchro/compte';
import { lireEtatSynchro, modifierEtatSynchro, oublierSynchroLocale } from '@/donnees/synchro/etat';
import { synchroniser } from '@/donnees/synchro/moteur';
import { creerAppareils } from '@/test/appareils';
import { creerServeurDeTest, type ServeurDeTest } from '@/test/serveurSynchro';
import { installerVerrousSimules } from '@/test/verrous';
import { NOM_VERROU_SYNCHRO } from '@/donnees/synchro/verrou';
import { genererFichierSauvegarde } from './export';
import { lireFichierSauvegarde } from './lecture';
import { restaurerSauvegarde } from './restauration';

const OPT = { iterations: 1000, iterationsMin: 1000 };
const MDP = 'mot de passe de test';

let serveur: ServeurDeTest;
let appareils: ReturnType<typeof creerAppareils>;
let clients: Record<string, ClientApi>;

beforeEach(async () => {
  await viderBase();
  await oublierSynchroLocale();
  serveur = await creerServeurDeTest();
  appareils = creerAppareils();
  clients = { A: serveur.nouveauClient(), B: serveur.nouveauClient() };
});

afterEach(async () => {
  definirClientApi(null);
  await serveur.fermer();
});

async function sur(nom: 'A' | 'B'): Promise<void> {
  await appareils.activer(nom);
  definirClientApi(clients[nom]!);
}

const saisie = (montantCentimes: number): SaisieOperation => ({ dateHeure: '2026-11-20T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes });
const montants = async () => (await db.operations.toArray()).map((o) => o.montantCentimes).sort((x, y) => x - y);

/** A (compte créé) et B (connecté) contiennent [1000, 2000] ; renvoie la sauvegarde de cet état. */
async function preparer() {
  await sur('A');
  await creerOperation(saisie(1000));
  await creerOperation(saisie(2000));
  await (await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT })).synchro;
  const { blob } = await genererFichierSauvegarde({ format: 'json' });
  const lu = await lireFichierSauvegarde(new File([blob], 'sauvegarde.json'));
  if (lu.chiffre) throw new Error('fichier chiffré inattendu');
  await sur('B');
  await (await connecterAppareil({ motDePasse: MDP, nomAppareil: 'B', ...OPT })).synchro;
  expect(await montants()).toEqual([1000, 2000]);
  await sur('A');
  return lu.sauvegarde;
}

describe('restauration sur un appareil synchronisé', () => {
  it('B (génération ancienne) reçoit la génération périmée ; « remplacer » donne exactement la sauvegarde', async () => {
    const sauvegarde = await preparer();
    await creerOperation(saisie(3000));
    await synchroniser();
    await sur('B');
    await synchroniser();
    expect(await montants()).toEqual([1000, 2000, 3000]);
    await sur('A');
    await restaurerSauvegarde(sauvegarde);
    expect(await montants()).toEqual([1000, 2000]);
    expect(await lireEtatSynchro()).toMatchObject({ generation: 2, restaurationAPropager: false, raccordement: 'fait', derniereErreur: null });
    expect(await db.outbox.count()).toBe(0);

    await sur('B');
    expect(await montants()).toEqual([1000, 2000, 3000]);
    await expect(synchroniser()).rejects.toMatchObject({ name: 'ErreurGenerationPerimee' });
    await (await choisirRaccordement('remplacer')).synchro;
    expect(await montants()).toEqual([1000, 2000]);
    expect((await lireEtatSynchro()).generation).toBe(2);
  });

  it('B « fusionner » : seule l’opération saisie hors ligne s’ajoute, ce qui n’est pas dans la sauvegarde disparaît', async () => {
    const sauvegarde = await preparer();
    await creerOperation(saisie(3000));
    await synchroniser();
    await sur('B');
    await synchroniser(); // B reçoit 3000
    expect(await montants()).toEqual([1000, 2000, 3000]);
    await creerOperation(saisie(4000)); // hors ligne, avant la restauration
    await sur('A');
    await restaurerSauvegarde(sauvegarde);

    await sur('B');
    await expect(synchroniser()).rejects.toMatchObject({ name: 'ErreurGenerationPerimee' });
    await (await choisirRaccordement('fusionner')).synchro;
    expect(await montants()).toEqual([1000, 2000, 4000]);
    await sur('A');
    await synchroniser();
    expect(await montants()).toEqual([1000, 2000, 4000]);
  });

  it('hors ligne : refus et aucune donnée locale modifiée', async () => {
    const sauvegarde = await preparer();
    await creerOperation(saisie(3000));
    definirClientApi({ ...clients.A!, pull: () => Promise.reject(new ErreurReseau()) });
    const avant = await montants();
    const instantanes = await db.instantanes.count();
    await expect(restaurerSauvegarde(sauvegarde)).rejects.toThrow('Connectez-vous à Internet : la restauration doit être transmise à vos autres appareils.');
    expect(await montants()).toEqual(avant);
    expect(await db.instantanes.count()).toBe(instantanes);
    expect(await lireEtatSynchro()).toMatchObject({ generation: 1 });
  });

  it('session expirée : refus (reconnexion) sans rien modifier', async () => {
    const sauvegarde = await preparer();
    await creerOperation(saisie(3000));
    definirClientApi({ ...clients.A!, pull: () => Promise.reject(new ErreurApi(401, 'non_connecte', 'Session expirée.')) });
    await expect(restaurerSauvegarde(sauvegarde)).rejects.toThrow('Reconnectez cet appareil (Paramètres › Synchronisation) avant de restaurer.');
    expect(await montants()).toEqual([1000, 2000, 3000]);
  });

  it('raccordement en attente ou génération périmée : refus sans rien modifier', async () => {
    const sauvegarde = await preparer();
    await sur('B');
    await creerOperation(saisie(5000));
    await sur('A');
    await restaurerSauvegarde(sauvegarde);
    await sur('B');
    // B est en retard d'une génération : le pré-cycle le détecte.
    const message = 'Terminez d’abord le raccordement de cet appareil (Paramètres › Synchronisation).';
    await expect(restaurerSauvegarde(sauvegarde)).rejects.toThrow(message);
    // Désormais B attend son raccordement.
    await expect(restaurerSauvegarde(sauvegarde)).rejects.toThrow(message);
    await expect(restaurerSauvegarde(sauvegarde)).rejects.toBeInstanceOf(ErreurMetier);
    expect(await montants()).toEqual([1000, 2000, 5000]);
  });

  it('échec réseau après la restauration locale : elle est conservée, l’erreur est notée, le cycle suivant propage', async () => {
    const sauvegarde = await preparer();
    await creerOperation(saisie(3000));
    await synchroniser();
    let calls = 0;
    definirClientApi({
      ...clients.A!,
      restaurationCompte: (g, id) => (++calls === 1 ? Promise.reject(new ErreurReseau()) : clients.A!.restaurationCompte(g, id)),
    });
    await restaurerSauvegarde(sauvegarde);
    expect(await montants()).toEqual([1000, 2000]);
    // Ancienne génération conservée, drapeau levé, erreur claire.
    expect(await lireEtatSynchro()).toMatchObject({ generation: 1, restaurationAPropager: true, derniereErreur: 'restauration_en_attente' });

    await synchroniser(); // le planificateur réessaie
    expect(await lireEtatSynchro()).toMatchObject({ generation: 2, restaurationAPropager: false, derniereErreur: null });
    expect(await db.outbox.count()).toBe(0);
    await sur('B');
    await expect(synchroniser()).rejects.toMatchObject({ name: 'ErreurGenerationPerimee' });
    await (await choisirRaccordement('remplacer')).synchro;
    expect(await montants()).toEqual([1000, 2000]);
  });

  it('échec de l’envoi après la propagation : la nouvelle génération est écrite et l’outbox garde de quoi renvoyer', async () => {
    const sauvegarde = await preparer();
    await creerOperation(saisie(3000));
    await synchroniser();
    await sur('B');
    await synchroniser();
    expect(await montants()).toEqual([1000, 2000, 3000]); // état de départ de B, différent de la sauvegarde
    await sur('A');
    definirClientApi({ ...clients.A!, push: () => Promise.reject(new ErreurReseau()) });
    await restaurerSauvegarde(sauvegarde);
    expect(await lireEtatSynchro()).toMatchObject({ generation: 2, restaurationAPropager: false });
    expect(await db.outbox.count()).toBeGreaterThan(0);
    definirClientApi(clients.A!);
    await synchroniser();
    expect(await db.outbox.count()).toBe(0);
    await sur('B');
    await expect(synchroniser()).rejects.toMatchObject({ name: 'ErreurGenerationPerimee' });
    expect((await lireEtatSynchro()).raccordement).toBe('generation');
    await (await choisirRaccordement('remplacer')).synchro;
    await synchroniser();
    expect(await montants()).toEqual([1000, 2000]);
  });

  it('une restauration en attente est propagée (identifiant propre) avant une nouvelle restauration', async () => {
    const sauvegarde = await preparer();
    await modifierEtatSynchro({ restaurationAPropager: true, restaurationId: 'ancienne' });
    const ids: string[] = [];
    definirClientApi({ ...clients.A!, restaurationCompte: (g, id) => (ids.push(id), clients.A!.restaurationCompte(g, id)) });
    await restaurerSauvegarde(sauvegarde);
    // Génération 2 : propagation en attente ; 3 : la nouvelle restauration.
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe('ancienne');
    expect(ids[1]).not.toBe('ancienne');
    expect(await lireEtatSynchro()).toMatchObject({ generation: 3, restaurationAPropager: false, restaurationId: null });
  });

  it('réponse perdue après la validation serveur : la nouvelle tentative est idempotente, les données restaurées arrivent sur B', async () => {
    const sauvegarde = await preparer();
    await creerOperation(saisie(3000));
    await synchroniser();
    let calls = 0;
    definirClientApi({
      ...clients.A!,
      restaurationCompte: async (g, id) => {
        const r = await clients.A!.restaurationCompte(g, id);
        if (++calls === 1) throw new ErreurReseau(); // le serveur a validé, la réponse est perdue
        return r;
      },
    });
    await restaurerSauvegarde(sauvegarde);
    expect(await lireEtatSynchro()).toMatchObject({ generation: 1, restaurationAPropager: true, raccordement: 'fait', derniereErreur: 'restauration_en_attente' });
    await synchroniser();
    expect(await lireEtatSynchro()).toMatchObject({ generation: 2, restaurationAPropager: false, raccordement: 'fait', derniereErreur: null });
    expect(calls).toBe(2);
    expect(await montants()).toEqual([1000, 2000]);
    await sur('B');
    await expect(synchroniser()).rejects.toMatchObject({ name: 'ErreurGenerationPerimee' });
    await (await choisirRaccordement('remplacer')).synchro;
    expect(await montants()).toEqual([1000, 2000]);
  });

  it('deux propagations simultanées de la même restauration : la seconde reçoit la réponse idempotente', async () => {
    await preparer();
    const [r1, r2] = await Promise.all([clients.A!.restaurationCompte(1, 'meme'), clients.A!.restaurationCompte(1, 'meme')]);
    expect(r1).toEqual({ generation: 2 });
    expect(r2).toEqual({ generation: 2 });
  });

  it('restauration faite entre-temps depuis un autre appareil : raccordement demandé, erreur « restauration_concurrente »', async () => {
    const sauvegarde = await preparer();
    definirClientApi({ ...clients.A!, restaurationCompte: () => Promise.reject(new ErreurReseau()) });
    await restaurerSauvegarde(sauvegarde);
    await clients.B!.restaurationCompte(1, 'autre-appareil');
    definirClientApi(clients.A!);
    await expect(synchroniser()).rejects.toMatchObject({ name: 'ErreurGenerationPerimee' });
    expect(await lireEtatSynchro()).toMatchObject({ raccordement: 'generation', derniereErreur: 'restauration_concurrente', restaurationAPropager: true });
    const instantanes = await db.instantanes.count();
    await (await choisirRaccordement('remplacer')).synchro;
    expect(await db.instantanes.count()).toBe(instantanes + 1);
    expect(await lireEtatSynchro()).toMatchObject({ raccordement: 'fait', restaurationAPropager: false, generation: 2 });
  });

  it('échec de l’écriture locale après la propagation : drapeau conservé, le cycle suivant recommence sans effet de bord', async () => {
    const sauvegarde = await preparer();
    const erreur = vi.spyOn(db.outbox, 'bulkAdd').mockRejectedValueOnce(new Error('quota'));
    await restaurerSauvegarde(sauvegarde);
    erreur.mockRestore();
    expect(await lireEtatSynchro()).toMatchObject({ generation: 1, restaurationAPropager: true });
    await synchroniser();
    expect(await lireEtatSynchro()).toMatchObject({ generation: 2, restaurationAPropager: false, restaurationId: null, derniereErreur: null });
    expect(await db.outbox.count()).toBe(0);
    await sur('B');
    await expect(synchroniser()).rejects.toMatchObject({ name: 'ErreurGenerationPerimee' });
    await (await choisirRaccordement('remplacer')).synchro;
    expect(await montants()).toEqual([1000, 2000]);
  });

  it('tant que la restauration n’est pas propagée, ni pull ni push', async () => {
    const sauvegarde = await preparer();
    let pull = 0;
    let push = 0;
    definirClientApi({
      ...clients.A!,
      restaurationCompte: () => Promise.reject(new ErreurReseau()),
      pull: (...a) => (pull++, clients.A!.pull(...a)),
      push: (...a) => (push++, clients.A!.push(...a)),
    });
    await restaurerSauvegarde(sauvegarde);
    const avant = pull; // le pré-cycle a tiré avant la restauration
    await expect(synchroniser()).rejects.toBeInstanceOf(ErreurReseau);
    expect(pull).toBe(avant);
    expect(push).toBe(0);
  });

  it('entre onglets : la réécriture locale attend le verrou de synchronisation détenu par un autre onglet', async () => {
    const sauvegarde = await preparer();
    await creerOperation(saisie(3000));
    await synchroniser();
    const verrous = installerVerrousSimules();
    try {
      // Le pré-cycle détient le verrou (réception bloquée) ; l'autre onglet le demande juste après lui.
      let libererPull!: () => void;
      const bloque = new Promise<void>((r) => (libererPull = r));
      definirClientApi({ ...clients.A!, pull: async (...a) => (await bloque, clients.A!.pull(...a)) });
      const restauration = restaurerSauvegarde(sauvegarde);
      await vi.waitFor(() => expect(verrous.detenus()).toEqual([NOM_VERROU_SYNCHRO]));
      const autreOnglet = verrous.detenir(NOM_VERROU_SYNCHRO);
      const instantanes = await db.instantanes.count();
      libererPull();
      const libererAutre = await autreOnglet;
      await new Promise((r) => setTimeout(r, 150));
      // Pré-cycle terminé, mais la réécriture attend l'autre onglet : rien n'est encore remplacé.
      expect(await montants()).toEqual([1000, 2000, 3000]);
      expect(await db.instantanes.count()).toBe(instantanes);
      libererAutre();
      definirClientApi(clients.A!);
      await restauration;
      expect(await montants()).toEqual([1000, 2000]);
      expect(await lireEtatSynchro()).toMatchObject({ generation: 2, restaurationAPropager: false });
      expect(verrous.detenus()).toEqual([]);
    } finally {
      verrous.retirer();
    }
  });

  it('sans synchronisation active : comportement inchangé', async () => {
    await creerOperation(saisie(1000));
    const { blob } = await genererFichierSauvegarde({ format: 'json' });
    const lu = await lireFichierSauvegarde(new File([blob], 's.json'));
    if (lu.chiffre) throw new Error('inattendu');
    await creerOperation(saisie(2000));
    await restaurerSauvegarde(lu.sauvegarde);
    expect(await montants()).toEqual([1000]);
    expect(await lireEtatSynchro()).toMatchObject({ actif: false });
    expect((await lireEtatSynchro()).restaurationAPropager).toBeUndefined();
  });
});
