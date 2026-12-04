// @vitest-environment node
/** Parcours du compte : création, connexion, raccordement, mot de passe, secours (deux appareils simulés). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaisieOperation } from '@/domaine/schemas';
import { LONGUEUR_MIN_MOT_DE_PASSE_SYNCHRO } from '@/domaine/synchro';
import { creerAppareils } from '@/test/appareils';
import { creerServeurDeTest, type ServeurDeTest } from '@/test/serveurSynchro';
import { installerVerrousSimules, type VerrousSimules } from '@/test/verrous';
import { db, viderBase } from '../db';
import { ErreurMetier, ErreurValidation } from '../erreurs';
import { ajouterPieceJointe } from '../piecesJointes';
import { creerOperation, modifierOperation, purgerOperation, supprimerOperation } from '../operations';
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
import { lireCleDonneesBrute, lireEtatSynchro, modifierEtatSynchro, oublierSynchroLocale } from './etat';
import { synchroniser } from './moteur';
import { abonnerExecution, type ExecutionSynchro } from './planificateur';
import { NOM_VERROU_SYNCHRO } from './verrou';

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

/** Crée le compte sur A et attend la fin de la première synchronisation (lancée par le planificateur). */
async function creerSurA(): Promise<string> {
  await sur('A');
  const { codeSecours, synchro } = await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT });
  await synchro;
  return codeSecours;
}

/** Connecte l'appareil courant et attend la fin de la première synchronisation. */
async function connecter(motDePasse: string, nomAppareil: string): Promise<{ raccordementRequis: boolean }> {
  const { raccordementRequis, synchro } = await connecterAppareil({ motDePasse, nomAppareil, ...OPT });
  await synchro;
  return { raccordementRequis };
}

async function raccorder(choix: 'fusionner' | 'remplacer'): Promise<void> {
  await (await choisirRaccordement(choix)).synchro;
}

/** Client dont le pull attend `liberer()` : observe un parcours avant la fin de sa synchronisation. */
function pullBloque(client: ClientApi): { client: ClientApi; liberer: () => void } {
  let liberer!: () => void;
  const bloque = new Promise<void>((r) => (liberer = r));
  return {
    client: {
      ...client,
      pull: async (...a) => {
        await bloque;
        return client.pull(...a);
      },
    },
    liberer,
  };
}

const CODE_SECOURS = /^([0-9A-Z]{5}-){4}[0-9A-Z]{5}$/;

describe('parcours du compte', () => {
  it('crée le compte, renvoie un code de secours et laisse B se connecter', async () => {
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 1000 }));
    const { codeSecours, synchro } = await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT });
    await synchro;
    expect(codeSecours).toMatch(CODE_SECOURS);
    const etat = await lireEtatSynchro();
    expect(etat).toMatchObject({ actif: true, raccordement: 'fait', generation: 1 });

    await sur('B');
    expect(await connecter(MDP, 'B')).toEqual({ raccordementRequis: false });
    expect(await montants()).toEqual([1000]);
  });

  it('le code de secours est rendu dès que le compte existe, sans attendre la première synchronisation', async () => {
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 1000 }));
    const { client, liberer } = pullBloque(clients.A!);
    definirClientApi(client);
    const { codeSecours, synchro } = await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT });
    try {
      expect(codeSecours).toMatch(CODE_SECOURS);
      // Compte actif et outbox remplie avant même la première réception : l'entrée de la saisie plus celle de l'envoi complet.
      expect(await lireEtatSynchro()).toMatchObject({ actif: true, raccordement: 'fait' });
      expect(await db.outbox.filter((o) => o.entite === 'operation').count()).toBe(2);
      let finie = false;
      void synchro.then(() => (finie = true));
      await new Promise((r) => setTimeout(r, 20));
      expect(finie).toBe(false);
    } finally {
      liberer();
      await synchro;
    }
    expect(await db.outbox.count()).toBe(0);
  });

  it('une panne locale après la création du compte en ligne ne fait jamais perdre le code de secours', async () => {
    await sur('A');
    await creerOperation(saisie());
    const panne = vi.spyOn(db.synchro, 'put').mockRejectedValue(new Error('disque plein'));
    const { codeSecours, synchro } = await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT });
    panne.mockRestore();
    await synchro;
    expect(codeSecours).toMatch(CODE_SECOURS);
  });

  it('outbox impossible à remplir après la création : code rendu, erreur notée, « Fusionner » à choisir pour tout renvoyer', async () => {
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 1000 }));
    const panne = vi.spyOn(db.outbox, 'bulkAdd').mockRejectedValueOnce(new Error('quota'));
    const { codeSecours, synchro } = await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT });
    panne.mockRestore();
    await synchro;
    expect(codeSecours).toMatch(CODE_SECOURS);
    expect(await lireEtatSynchro()).toMatchObject({ actif: true, raccordement: 'premier', derniereErreur: 'quota' });
    await raccorder('fusionner');
    await sur('B');
    await connecter(MDP, 'B');
    expect(await montants()).toEqual([1000]);
  });

  it('connexion : la main est rendue aussitôt, la première réception passe par le planificateur (progression publiée)', async () => {
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 1000 }));
    await creerSurA2();
    await sur('B');
    const evenements: ExecutionSynchro[] = [];
    const desabonner = abonnerExecution((e) => evenements.push({ ...e }));
    const { client, liberer } = pullBloque(clients.B!);
    definirClientApi(client);
    const { raccordementRequis, synchro } = await connecterAppareil({ motDePasse: MDP, nomAppareil: 'B', ...OPT });
    try {
      expect(raccordementRequis).toBe(false);
      // Le cycle du planificateur est en cours (réception bloquée) alors que la connexion a rendu la main.
      await vi.waitFor(() => expect(evenements.at(-1)?.enCours).toBe(true));
      expect(await montants()).toEqual([]);
    } finally {
      liberer();
      await synchro;
      desabonner();
    }
    expect(evenements.some((e) => e.enCours && e.recus > 0)).toBe(true);
    expect(evenements.at(-1)).toMatchObject({ enCours: false, erreur: null });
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
    await creerSurA2();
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
    expect(await connecter(MDP, 'B')).toEqual({ raccordementRequis: true });
    expect((await lireEtatSynchro()).raccordement).toBe('premier');
    await expect(synchroniser()).rejects.toMatchObject({ name: 'ErreurRaccordementRequis' });
    const evenements: ExecutionSynchro[] = [];
    const desabonner = abonnerExecution((e) => evenements.push({ ...e }));
    await raccorder('fusionner');
    desabonner();
    // La synchronisation qui suit le raccordement passe par le planificateur (progression visible).
    expect(evenements.some((e) => e.enCours && e.recus > 0)).toBe(true);
    expect(await montants()).toEqual([1000, 2000]);
    await sur('A');
    await synchroniser();
    expect(await montants()).toEqual([1000, 2000]);
    await expect(choisirRaccordement('fusionner')).rejects.toBeInstanceOf(ErreurMetier);
  });

  async function creerSurA2() {
    await (await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT })).synchro;
  }

  it('B avec des données : remplacer donne exactement les données de A, avec instantané', async () => {
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 1000 }));
    await creerSurA2();
    await sur('B');
    await creerOperation(saisie({ montantCentimes: 2000 }));
    const auditAvant = await db.audit.count();
    await connecter(MDP, 'B');
    await raccorder('remplacer');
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
    await connecter('nouveau mot de passe 1', 'B');
    expect(await montants()).toEqual([1000]);
  });

  it('secours depuis A : B se reconnecte avec le nouveau mot de passe et retrouve les données', async () => {
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 1000 }));
    const code = await creerSurA();
    await (await reinitialiserMotDePasse(code, 'nouveau mot de passe 2', OPT)).synchro;
    await sur('B');
    await connecter('nouveau mot de passe 2', 'B');
    expect(await montants()).toEqual([1000]);
    // A garde une session valide et synchronise toujours.
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 3000 }));
    await synchroniser();
    await sur('B');
    await synchroniser();
    expect(await montants()).toEqual([1000, 3000]);
  });

  it('mot de passe réinitialisé par le code de secours : « non_connecte » effacé et synchronisation relancée', async () => {
    await sur('A');
    const code = await creerSurA();
    await modifierEtatSynchro({ derniereErreur: 'non_connecte' });
    await creerOperation(saisie({ montantCentimes: 2000 }));
    const { synchro } = await reinitialiserMotDePasse(code, 'nouveau mot de passe 2', OPT);
    expect((await lireEtatSynchro()).derniereErreur).toBeNull();
    await synchro;
    expect(await lireEtatSynchro()).toMatchObject({ derniereErreur: null, derniereSynchroLe: expect.any(String) as unknown });
    expect(await db.outbox.count()).toBe(0);
  });

  it('secours sans clé locale : ErreurMetier', async () => {
    const code = await creerSurA();
    await sur('B');
    await expect(reinitialiserMotDePasse(code, 'nouveau mot de passe 2', OPT)).rejects.toThrow(/Aucun appareil connecté/);
  });

  it('remise à zéro, nouveau compte depuis un autre appareil, puis A fusionne : tout est renvoyé', async () => {
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 1000 }));
    const code = await creerSurA();
    await remettreCompteAZero(code);
    expect((await lireEtatSynchro()).actif).toBe(false);
    expect(await lireCleDonneesBrute()).toBeNull();
    expect(await montants()).toEqual([1000]);

    await sur('B');
    await (await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: 'autre mot de passe 3', nomAppareil: 'B', ...OPT })).synchro;
    await sur('A');
    expect(await connecter('autre mot de passe 3', 'A')).toEqual({ raccordementRequis: true });
    await raccorder('fusionner');
    await sur('B');
    await synchroniser();
    expect(await montants()).toEqual([1000]);
  });

  it('reconnexion du même compte : curseur, révisions et raccordement conservés, aucune question', async () => {
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 1000 }));
    await creerSurA();
    await creerOperation(saisie({ montantCentimes: 2000 }));
    await synchroniser();
    const avant = await lireEtatSynchro();
    const revisions = await db.revisionsSynchro.count();
    expect(avant.curseur).toBeGreaterThan(0);
    expect(revisions).toBeGreaterThan(0);
    await modifierEtatSynchro({ derniereErreur: 'non_connecte', appareilId: 'ancien' });
    await creerOperation(saisie({ montantCentimes: 3000 }));
    const enAttente = await db.outbox.count();

    expect(await connecter(MDP, 'A')).toEqual({ raccordementRequis: false });
    const apres = await lireEtatSynchro();
    expect(apres).toMatchObject({ actif: true, raccordement: 'fait', generation: avant.generation, derniereErreur: null });
    expect(apres.appareilId).not.toBe('ancien');
    expect(apres.curseur).toBeGreaterThanOrEqual(avant.curseur);
    expect(await db.revisionsSynchro.count()).toBeGreaterThanOrEqual(revisions);
    expect(await montants()).toEqual([1000, 2000, 3000]);
    // La modification locale a été envoyée par la synchro initiale, rien n'a été supprimé.
    expect(await db.outbox.count()).toBeLessThanOrEqual(enAttente);
  });

  it('compte recréé après une remise à zéro : le parcours de raccordement habituel s’applique', async () => {
    await sur('A');
    await creerOperation(saisie({ montantCentimes: 1000 }));
    const code = await creerSurA();
    await sur('B');
    await remettreCompteAZero(code);
    await (await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: 'autre mot de passe 3', nomAppareil: 'B', ...OPT })).synchro;
    await sur('A');
    expect(await connecter('autre mot de passe 3', 'A')).toEqual({ raccordementRequis: true });
    expect(await lireEtatSynchro()).toMatchObject({ raccordement: 'premier', curseur: 0 });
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
    const { codeSecours, synchro } = await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT });
    await synchro;
    expect(codeSecours).toMatch(CODE_SECOURS);
    // Panne réseau : reprise par le planificateur, rien n'est noté comme erreur.
    expect(await lireEtatSynchro()).toMatchObject({ actif: true, derniereErreur: null });
  });

  it('création refusée sur un appareil qui contient les données de démonstration, avant tout appel au serveur', async () => {
    await sur('A');
    const op = await creerOperation(saisie());
    await db.operations.put({ ...op, demo: true });
    await expect(creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT })).rejects.toThrow(
      /données de démonstration/,
    );
    expect(await clients.A!.etatCompte()).toEqual({ existe: false });
    expect((await lireEtatSynchro()).actif).toBe(false);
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

  it('secours : la génération locale n’est pas modifiée (le moteur détecte la restauration ailleurs)', async () => {
    const code = await creerSurA();
    await clients.A!.restaurationCompte(1, 'r-1');
    const { synchro } = await reinitialiserMotDePasse(code, 'nouveau mot de passe 2', OPT);
    expect((await lireEtatSynchro()).generation).toBe(1);
    // La synchronisation relancée après le secours rencontre la génération périmée : raccordement à choisir.
    await synchro;
    expect(await lireEtatSynchro()).toMatchObject({ generation: 1, raccordement: 'generation' });
  });

  it('secours refusé quand le compte en ligne a été recréé depuis la connexion de l’appareil', async () => {
    const codeA = await creerSurA();
    await clients.B!.remiseAZero({ codeSecours: codeA });
    await sur('B');
    await (await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: 'autre mot de passe 3', nomAppareil: 'B', ...OPT })).synchro;
    await sur('A');
    // A garde l'ancienne clé de données ; même avec un code valide du nouveau compte, la ré-emballer casserait le compte.
    await expect(reinitialiserMotDePasse('AAAAA-AAAAA-AAAAA-AAAAA-AAAAA', 'nouveau mot de passe 2', OPT)).rejects.toThrow(/recréé/);
  });

  it('une erreur non réseau pendant la première synchro ne fait pas perdre le code de secours', async () => {
    await sur('A');
    await creerOperation(saisie());
    definirClientApi({ ...clients.A!, pull: () => Promise.reject(new ErreurApi(500, 'interne', 'Panne serveur.')) });
    const { codeSecours, synchro } = await creerCompteSynchro({ codeInscription: serveur.codeInscription, motDePasse: MDP, nomAppareil: 'A', ...OPT });
    expect(codeSecours).toMatch(CODE_SECOURS);
    await synchro;
    expect((await lireEtatSynchro()).derniereErreur).toBe('Panne serveur.');
  });

  it('connexion d’un appareil sans données : les anciennes suppressions en attente sont abandonnées', async () => {
    await sur('A');
    const op = await creerOperation(saisie({ montantCentimes: 1000 }));
    await creerSurA2();
    await sur('B');
    await db.outbox.add({ entite: 'operation', entiteId: op.id, action: 'delete', horodatage: new Date().toISOString(), version: 9 } as never);
    expect(await connecter(MDP, 'B')).toEqual({ raccordementRequis: false });
    expect(await db.outbox.filter((o) => o.entite !== 'audit').count()).toBe(0);
    expect(await montants()).toEqual([1000]);
    await sur('A');
    await synchroniser();
    expect(await montants()).toEqual([1000]);
  });

  it('connexion d’un appareil sans données : la purge de l’outbox et l’activation forment une seule transaction', async () => {
    await sur('A');
    const op = await creerOperation(saisie({ montantCentimes: 1000 }));
    await creerSurA2();
    await sur('B');
    await db.outbox.add({ entite: 'operation', entiteId: op.id, action: 'delete', horodatage: new Date().toISOString(), version: 9 } as never);
    vi.spyOn(db.outbox, 'filter').mockImplementationOnce(() => {
      throw new Error('panne de purge');
    });
    await expect(connecterAppareil({ motDePasse: MDP, nomAppareil: 'B', ...OPT })).rejects.toThrow('panne de purge');
    vi.restoreAllMocks();
    // Rien n'a été activé : aucun cycle ne peut envoyer l'ancienne suppression.
    expect((await lireEtatSynchro()).actif).toBe(false);
    expect(await lireCleDonneesBrute()).toBeNull();
  });

  describe('exclusion avec un cycle en cours (verrou de synchronisation)', () => {
    let verrous: VerrousSimules | null = null;
    afterEach(() => {
      verrous?.retirer();
      verrous = null;
    });
    const patienter = () => new Promise((r) => setTimeout(r, 150));

    /** A et B synchronisés sur [1000]. */
    async function preparerB() {
      await sur('A');
      await creerOperation(saisie({ montantCentimes: 1000 }));
      await creerSurA2();
      await sur('B');
      await connecter(MDP, 'B');
      expect(await montants()).toEqual([1000]);
    }

    it('dans l’onglet : une réécriture de raccordement ne s’intercale pas dans un cycle en cours', async () => {
      await preparerB();
      const { client, liberer } = pullBloque(clients.B!);
      definirClientApi(client);
      const cycle = synchroniser();
      let choix!: ReturnType<typeof choisirRaccordement>;
      try {
        await new Promise((r) => setTimeout(r, 20)); // cycle bloqué dans la réception
        // Ce qu'écrirait le cycle d'un autre onglet après une restauration faite ailleurs.
        await modifierEtatSynchro({ raccordement: 'generation' });
        const instantanes = await db.instantanes.count();
        choix = choisirRaccordement('remplacer');
        await patienter();
        expect(await montants()).toEqual([1000]);
        expect(await db.instantanes.count()).toBe(instantanes);
        expect((await lireEtatSynchro()).raccordement).toBe('generation');
      } finally {
        liberer();
      }
      definirClientApi(clients.B!);
      await cycle;
      await (await choix).synchro;
      expect(await lireEtatSynchro()).toMatchObject({ raccordement: 'fait', derniereErreur: null });
      expect(await montants()).toEqual([1000]);
    });

    it('entre onglets : raccordement et synchronisation attendent le verrou détenu par un autre onglet', async () => {
      await preparerB();
      await modifierEtatSynchro({ raccordement: 'generation' });
      verrous = installerVerrousSimules();
      const liberer = await verrous.detenir(NOM_VERROU_SYNCHRO);
      const instantanes = await db.instantanes.count();
      const choix = choisirRaccordement('remplacer');
      await patienter();
      expect(await montants()).toEqual([1000]);
      expect(await db.instantanes.count()).toBe(instantanes);
      liberer();
      await (await choix).synchro;
      expect(await lireEtatSynchro()).toMatchObject({ raccordement: 'fait' });
      expect(await montants()).toEqual([1000]);

      const libererEncore = await verrous.detenir(NOM_VERROU_SYNCHRO);
      let fini = false;
      const cycle = synchroniser().then(() => (fini = true));
      await patienter();
      expect(fini).toBe(false);
      libererEncore();
      await cycle;
      expect(verrous.detenus()).toEqual([]);
    });
  });

  describe('raccordement après une restauration ailleurs (génération)', () => {
    /** A et B synchronisés sur X et Y ; A restaure le compte ; B modifie X, purge Y et ajoute un justificatif. */
    async function preparer() {
      await sur('A');
      await creerOperation(saisie({ montantCentimes: 1000, commentaire: 'X' }));
      const y = await creerOperation(saisie({ montantCentimes: 2000, commentaire: 'Y' }));
      await creerSurA2();
      await sur('B');
      await connecter(MDP, 'B');
      expect(await montants()).toEqual([1000, 2000]);
      await clients.A!.restaurationCompte(1, 'r-1');
      const x = (await db.operations.toArray()).find((o) => o.commentaire === 'X')!;
      await modifierOperation(x.id, { commentaire: 'X modifiée' });
      await supprimerOperation(y.id);
      await purgerOperation(y.id);
      await ajouterPieceJointe(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), 'scan.png');
      await expect(synchroniser()).rejects.toMatchObject({ name: 'ErreurGenerationPerimee' });
      expect((await lireEtatSynchro()).raccordement).toBe('generation');
      return { x, y };
    }

    /** Client B dont le pull échoue : on observe l'état juste après le raccordement, avant toute synchro. */
    const horsPull = () => definirClientApi({ ...clients.B!, pull: () => Promise.reject(new ErreurReseau()) });

    it('remplacer : instantané, outbox réduite à l’audit, génération mise à jour, justificatifs gardés', async () => {
      await preparer();
      horsPull();
      await raccorder('remplacer');
      const etat = await lireEtatSynchro();
      expect(etat).toMatchObject({ raccordement: 'fait', generation: 2, curseur: 0 });
      expect(await db.revisionsSynchro.count()).toBe(0);
      expect(await db.instantanes.count()).toBe(1);
      expect(await db.operations.count()).toBe(0);
      expect(await db.piecesJointes.count()).toBe(1);
      expect((await db.outbox.toArray()).every((o) => o.entite === 'audit')).toBe(true);
      // Le journal d'audit n'est jamais vidé.
      expect(await db.audit.count()).toBeGreaterThan(0);

      definirClientApi(clients.B!);
      await synchroniser();
      // Le compte restauré est vide : B repart exactement de lui.
      expect(await montants()).toEqual([]);
      expect(await db.piecesJointes.count()).toBe(1);
    });

    it('fusionner : instantané, modifications en attente gardées (édition), génération mise à jour, justificatifs gardés', async () => {
      const { x, y } = await preparer();
      horsPull();
      await raccorder('fusionner');
      const etat = await lireEtatSynchro();
      expect(etat).toMatchObject({ raccordement: 'fait', generation: 2, curseur: 0 });
      expect(await db.revisionsSynchro.count()).toBe(0);
      expect(await db.instantanes.count()).toBe(1);
      expect(await db.piecesJointes.count()).toBe(1);
      expect((await db.operations.toArray()).map((o) => o.id)).toEqual([x.id]);
      expect((await db.operations.get(x.id))?.commentaire).toBe('X modifiée');
      expect(await db.operations.get(y.id)).toBeUndefined();
      // Les entrées en attente (édition, suppression, justificatif) restent à envoyer.
      expect((await db.outbox.toArray()).some((o) => o.entite === 'operation' && o.entiteId === y.id && o.action === 'delete')).toBe(true);

      definirClientApi(clients.B!);
      await synchroniser();
      expect((await db.operations.get(x.id))?.commentaire).toBe('X modifiée');
      expect(await db.operations.get(y.id)).toBeUndefined();
      expect((await lireEtatSynchro()).raccordement).toBe('fait');
    });
  });
});
