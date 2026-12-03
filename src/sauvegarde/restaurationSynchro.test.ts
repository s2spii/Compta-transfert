// @vitest-environment node
/** Restauration d'une sauvegarde sur un appareil synchronisé : tout le compte revient à la sauvegarde. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
  await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT });
  const { blob } = await genererFichierSauvegarde({ format: 'json' });
  const lu = await lireFichierSauvegarde(new File([blob], 'sauvegarde.json'));
  if (lu.chiffre) throw new Error('fichier chiffré inattendu');
  await sur('B');
  await connecterAppareil({ motDePasse: MDP, nomAppareil: 'B', ...OPT });
  expect(await montants()).toEqual([1000, 2000]);
  await sur('A');
  return lu.sauvegarde;
}

describe('restauration sur un appareil synchronisé', () => {
  it('B (génération ancienne) reçoit la génération périmée ; « remplacer » donne exactement la sauvegarde', async () => {
    const sauvegarde = await preparer();
    await creerOperation(saisie(3000));
    await synchroniser();
    await restaurerSauvegarde(sauvegarde);
    expect(await montants()).toEqual([1000, 2000]);
    expect(await lireEtatSynchro()).toMatchObject({ generation: 2, restaurationAPropager: false, raccordement: 'fait', derniereErreur: null });
    expect(await db.outbox.count()).toBe(0);

    await sur('B');
    expect(await montants()).toEqual([1000, 2000]);
    await expect(synchroniser()).rejects.toMatchObject({ name: 'ErreurGenerationPerimee' });
    await choisirRaccordement('remplacer');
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
    await choisirRaccordement('fusionner');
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
      restaurationCompte: (g) => (++calls === 1 ? Promise.reject(new ErreurReseau()) : clients.A!.restaurationCompte(g)),
    });
    await restaurerSauvegarde(sauvegarde);
    expect(await montants()).toEqual([1000, 2000]);
    // Ancienne génération conservée, drapeau levé, erreur claire.
    expect(await lireEtatSynchro()).toMatchObject({ generation: 1, restaurationAPropager: true, derniereErreur: expect.stringContaining('injoignable') as unknown });

    await synchroniser(); // le planificateur réessaie
    expect(await lireEtatSynchro()).toMatchObject({ generation: 2, restaurationAPropager: false, derniereErreur: null });
    expect(await db.outbox.count()).toBe(0);
    await sur('B');
    await expect(synchroniser()).rejects.toMatchObject({ name: 'ErreurGenerationPerimee' });
    await choisirRaccordement('remplacer');
    expect(await montants()).toEqual([1000, 2000]);
  });

  it('échec de l’envoi après la propagation : la nouvelle génération est écrite et l’outbox garde de quoi renvoyer', async () => {
    const sauvegarde = await preparer();
    definirClientApi({ ...clients.A!, push: () => Promise.reject(new ErreurReseau()) });
    await restaurerSauvegarde(sauvegarde);
    expect(await lireEtatSynchro()).toMatchObject({ generation: 2, restaurationAPropager: false });
    expect(await db.outbox.count()).toBeGreaterThan(0);
    definirClientApi(clients.A!);
    await synchroniser();
    expect(await db.outbox.count()).toBe(0);
    await sur('B');
    await choisirRaccordement('remplacer').catch(() => undefined);
    await synchroniser().catch(() => undefined);
    expect(await montants()).toEqual([1000, 2000]);
  });

  it('une restauration en attente est propagée avant une nouvelle restauration', async () => {
    const sauvegarde = await preparer();
    await modifierEtatSynchro({ restaurationAPropager: true });
    await restaurerSauvegarde(sauvegarde);
    // Génération 2 : propagation en attente ; 3 : la nouvelle restauration.
    expect(await lireEtatSynchro()).toMatchObject({ generation: 3, restaurationAPropager: false });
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
