// @vitest-environment node
/** Parcours du compte : création, connexion, raccordement, mot de passe, secours (deux appareils simulés). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SaisieOperation } from '@/domaine/schemas';
import { LONGUEUR_MIN_MOT_DE_PASSE_SYNCHRO } from '@/domaine/synchro';
import { creerAppareils } from '@/test/appareils';
import { creerServeurDeTest, type ServeurDeTest } from '@/test/serveurSynchro';
import { db, viderBase } from '../db';
import { ErreurMetier, ErreurValidation } from '../erreurs';
import { creerOperation } from '../operations';
import { ErreurApi, ErreurReseau, definirClientApi, type ClientApi } from './client';
import {
  aDesDonneesMetier,
  changerMotDePasseSynchro,
  choisirRaccordement,
  connecterAppareil,
  contientDemo,
  creerCompteSynchro,
  deconnecterAppareil,
  reinitialiserMotDePasse,
  remettreCompteAZero,
} from './compte';
import { lireCleDonneesBrute, lireEtatSynchro, oublierSynchroLocale } from './etat';
import { synchroniser } from './moteur';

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

const saisie = (partiel: Partial<SaisieOperation> = {}): SaisieOperation => ({
  dateHeure: '2026-11-20T10:00:00.000Z',
  operateur: 'WU',
  type: 'ENVOI',
  montantCentimes: 10_000,
  ...partiel,
});

const montants = async () => (await db.operations.toArray()).map((o) => o.montantCentimes).sort((x, y) => x - y);

async function creerSurA(): Promise<string> {
  await sur('A');
  const { codeSecours } = await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT });
  return codeSecours;
}

describe('parcours du compte', () => {
  it('crée le compte, renvoie un code de secours et laisse B se connecter', async () => {
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 1000 }));
    const { codeSecours } = await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT });
    expect(codeSecours).toMatch(/^([0-9A-Z]{5}-){4}[0-9A-Z]{5}$/);
    const etat = await lireEtatSynchro();
    expect(etat).toMatchObject({ actif: true, raccordement: 'fait', generation: 1 });

    await sur('B');
    expect(await connecterAppareil({ motDePasse: MDP, nomAppareil: 'B', ...OPT })).toEqual({ raccordementRequis: false });
    expect(await montants()).toEqual([1000]);
  });

  it('refuse un mauvais mot de passe', async () => {
    await creerSurA();
    await sur('B');
    await expect(connecterAppareil({ motDePasse: 'un autre mot de passe', nomAppareil: 'B', ...OPT })).rejects.toMatchObject({
      name: 'ErreurApi',
      code: 'identifiants_invalides',
    });
    expect((await lireEtatSynchro()).actif).toBe(false);
  });

  it('refuse un mot de passe trop court et des itérations serveur trop faibles', async () => {
    await sur('A');
    await expect(creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: 'court', nomAppareil: 'A', ...OPT })).rejects.toBeInstanceOf(
      ErreurValidation,
    );
    expect('court'.length).toBeLessThan(LONGUEUR_MIN_MOT_DE_PASSE_SYNCHRO);
    await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT });
    await sur('B');
    // Plancher par défaut (310 000) : le compte de test, à 1000 itérations, est refusé avant toute dérivation.
    await expect(connecterAppareil({ motDePasse: MDP, nomAppareil: 'B' })).rejects.toBeInstanceOf(ErreurMetier);
    expect((await lireEtatSynchro()).actif).toBe(false);
  });

  it("ne journalise aucun secret et trace l'événement", async () => {
    const code = await creerSurA();
    const lignes = JSON.stringify(await db.audit.toArray());
    expect(lignes).toContain('synchronisation');
    expect(lignes).not.toContain(MDP);
    expect(lignes).not.toContain(code);
  });

  it('B avec des données : fusionner donne l’union', async () => {
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 1000 }));
    await creerSurA2();
    await sur('B');
    await creerOperation(saisie({ montantCentimes: 2000 }));
    expect(await connecterAppareil({ motDePasse: MDP, nomAppareil: 'B', ...OPT })).toEqual({ raccordementRequis: true });
    expect((await lireEtatSynchro()).raccordement).toBe('premier');
    await expect(synchroniser()).rejects.toMatchObject({ name: 'ErreurRaccordementRequis' });
    await choisirRaccordement('fusionner');
    expect(await montants()).toEqual([1000, 2000]);
    await sur('A');
    await synchroniser();
    expect(await montants()).toEqual([1000, 2000]);
    await expect(choisirRaccordement('fusionner')).rejects.toBeInstanceOf(ErreurMetier);
  });

  async function creerSurA2() {
    await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT });
  }

  it('B avec des données : remplacer donne exactement les données de A, avec instantané', async () => {
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 1000 }));
    await creerSurA2();
    await sur('B');
    await creerOperation(saisie({ montantCentimes: 2000 }));
    const auditAvant = await db.audit.count();
    await connecterAppareil({ motDePasse: MDP, nomAppareil: 'B', ...OPT });
    await choisirRaccordement('remplacer');
    expect(await montants()).toEqual([1000]);
    expect(await db.instantanes.count()).toBe(1);
    expect(await db.audit.count()).toBeGreaterThanOrEqual(auditAvant);
    await sur('A');
    await synchroniser();
    expect(await montants()).toEqual([1000]);
  });

  it('changement de mot de passe : l’ancien est refusé, le nouveau marche sur B', async () => {
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 1000 }));
    await creerSurA2();
    await expect(changerMotDePasseSynchro('mauvais mot de passe', 'nouveau mot de passe 1', OPT)).rejects.toMatchObject({ code: 'identifiants_invalides' });
    await expect(changerMotDePasseSynchro(MDP, 'court', OPT)).rejects.toBeInstanceOf(ErreurValidation);
    await changerMotDePasseSynchro(MDP, 'nouveau mot de passe 1', OPT);
    await sur('B');
    await expect(connecterAppareil({ motDePasse: MDP, nomAppareil: 'B', ...OPT })).rejects.toBeInstanceOf(ErreurApi);
    await connecterAppareil({ motDePasse: 'nouveau mot de passe 1', nomAppareil: 'B', ...OPT });
    expect(await montants()).toEqual([1000]);
  });

  it('secours depuis A : B se reconnecte avec le nouveau mot de passe et retrouve les données', async () => {
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 1000 }));
    const code = await creerSurA();
    await reinitialiserMotDePasse(code, 'nouveau mot de passe 2', OPT);
    await sur('B');
    await connecterAppareil({ motDePasse: 'nouveau mot de passe 2', nomAppareil: 'B', ...OPT });
    expect(await montants()).toEqual([1000]);
    // A garde une session valide et synchronise toujours.
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 3000 }));
    await synchroniser();
    await sur('B');
    await synchroniser();
    expect(await montants()).toEqual([1000, 3000]);
  });

  it('secours sans clé locale : ErreurMetier', async () => {
    const code = await creerSurA();
    await sur('B');
    await expect(reinitialiserMotDePasse(code, 'nouveau mot de passe 2', OPT)).rejects.toThrow(/Aucun appareil connecté/);
  });

  it('remise à zéro puis nouveau compte : A fusionne et renvoie tout', async () => {
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 1000 }));
    const code = await creerSurA();
    await remettreCompteAZero(code);
    expect((await lireEtatSynchro()).actif).toBe(false);
    expect(await lireCleDonneesBrute()).toBeNull();
    expect(await montants()).toEqual([1000]);

    await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: 'autre mot de passe 3', nomAppareil: 'A', ...OPT });
    await sur('B');
    expect(await connecterAppareil({ motDePasse: 'autre mot de passe 3', nomAppareil: 'B', ...OPT })).toEqual({ raccordementRequis: false });
    expect(await montants()).toEqual([1000]);
  });

  it('déconnecter oublie l’état et la clé sans toucher aux données ni à l’outbox', async () => {
    await creerSurA();
    await creerOperation(saisie());
    const outbox = await db.outbox.count();
    serveur.couperReseau(clients.A!, true);
    await deconnecterAppareil();
    expect(await lireCleDonneesBrute()).toBeNull();
    expect((await lireEtatSynchro()).actif).toBe(false);
    expect(await db.operations.count()).toBe(1);
    // Seule l'entrée d'audit de la déconnexion s'ajoute : rien n'est retiré de l'outbox.
    expect(await db.outbox.count()).toBe(outbox + 1);
  });

  it('une panne réseau lors de la synchro initiale ne fait pas échouer la création', async () => {
    await sur('A');
    await creerOperation(saisie());
    const original = clients.A!;
    const sansPush = { ...original, pull: () => Promise.reject(new ErreurReseau()) } as ClientApi;
    definirClientApi(sansPush);
    await expect(
      creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT }),
    ).resolves.toHaveProperty('codeSecours');
    expect((await lireEtatSynchro()).actif).toBe(true);
  });

  it('détecte données métier et démonstration', async () => {
    expect(await aDesDonneesMetier()).toBe(false);
    expect(await contientDemo()).toBe(false);
    await creerOperation(saisie());
    expect(await aDesDonneesMetier()).toBe(true);
    expect(await contientDemo()).toBe(false);
    const op = (await db.operations.toArray())[0]!;
    await db.operations.put({ ...op, demo: true });
    expect(await contientDemo()).toBe(true);
  });
});
