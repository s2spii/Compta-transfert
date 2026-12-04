// @vitest-environment node
/**
 * Sauvegarde / restauration : aller-retour complet (JSON, ZIP, chiffré), validation et refus
 * des fichiers invalides.
 */
import JSZip from 'jszip';
import { beforeEach, describe, expect, it } from 'vitest';
import { cloturerJournee } from '@/donnees/journees';
import { db, TABLES, viderBase } from '@/donnees/db';
import { creerDepot } from '@/donnees/depots';
import { ErreurMetier } from '@/donnees/erreurs';
import { creerOperation } from '@/donnees/operations';
import { lireParametres, mettreAJourParametres } from '@/donnees/parametres';
import { creerProfil } from '@/donnees/profilsImport';
import { ErreurDechiffrement } from '@/securite/chiffrement';
import { activerPin } from '@/securite/verrouillage';
import { FORMAT_SAUVEGARDE, TABLES_SAUVEGARDEES, TAILLE_MAX_SAUVEGARDE_OCTETS } from './format';
import { enregistrerSauvegardeEffectuee, genererFichierSauvegarde } from './export';
import { dechiffrerFichierSauvegarde, lireFichierSauvegarde, type FichierSauvegarde } from './lecture';
import { apercuSauvegarde, restaurerSauvegarde } from './restauration';

const OCTETS_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 250, 251, 252]);

async function peupler(): Promise<void> {
  await mettreAJourParametres({ nomPoste: 'Caisse avant', toleranceEcartCentimes: 250, fraisDansBalance: { WU: 'frais', RIA: 'aucun', MG: 'aucun' } });
  await creerOperation({ dateHeure: '2026-11-28T09:15:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 25_000, fraisCentimes: 900, mtcn: '123-456-7890', client: 'Aminata Diallo' });
  await creerOperation({ dateHeure: '2026-11-28T10:00:00.000Z', operateur: 'RIA', type: 'RECEPTION', montantCentimes: 12_050, commentaire: 'Retrait « urgent »' });
  await creerOperation({ dateHeure: '2026-11-29T11:00:00.000Z', operateur: 'MG', type: 'ENVOI', montantCentimes: 4_000, statut: 'brouillon' });
  await creerDepot(
    { dateHeure: '2026-11-28T16:00:00.000Z', montantCentimes: 30_000, repartition: [{ operateur: 'WU', montantCentimes: 30_000 }], banque: 'Banque du coin', compteMasque: '•••• 1234' },
    { pieceJointe: new Blob([OCTETS_PNG], { type: 'image/png' }) },
  );
  await cloturerJournee('2026-11-28', 'RAS');
  await creerProfil({
    nom: 'Profil test',
    operateur: 'WU',
    encodage: 'auto',
    separateur: ';',
    lignesAIgnorer: 0,
    aEntete: true,
    mapping: { montant: 'Montant', dateHeure: 0 },
    formatDate: 'dd/MM/yyyy HH:mm',
    separateurDecimal: ',',
    valeursType: { ENVOI: ['E'], RECEPTION: ['R'] },
    typeSelonSigne: false,
    valeursParDefaut: {},
    version: 1,
  });
}

type Contenu = Record<string, unknown[]>;

async function contenuBase(): Promise<Contenu> {
  const resultat: Contenu = {};
  for (const t of TABLES) resultat[t] = await db.table(t).toArray();
  return resultat;
}

async function octetsPieces(): Promise<number[][]> {
  const pieces = await db.piecesJointes.toArray();
  return Promise.all(pieces.map(async (p) => Array.from(new Uint8Array(await p.contenu.arrayBuffer()))));
}

function sauvegardeClaire(f: FichierSauvegarde) {
  if (f.chiffre) throw new Error('fichier chiffré inattendu');
  return f.sauvegarde;
}

function fichierJson(objet: unknown): Blob {
  return new Blob([JSON.stringify(objet)], { type: 'application/json' });
}

beforeEach(async () => {
  await viderBase();
});

describe('aller-retour export → vider → restaurer', () => {
  for (const format of ['json', 'zip'] as const) {
    it(`restaure des données identiques, pièces jointes comprises (${format.toUpperCase()})`, async () => {
      await peupler();
      const avant = await contenuBase();
      const piecesAvant = await octetsPieces();

      const { blob, nomFichier, meta } = await genererFichierSauvegarde({ format });
      expect(nomFichier).toMatch(new RegExp(`^sauvegarde_\\d{4}-\\d{2}-\\d{2}_\\d{4}\\.${format}$`));
      expect(meta.compteurs).toMatchObject({ operations: 3, depots: 1, piecesJointes: 1, journees: 1, profilsImport: 1 });

      await viderBase();
      expect(await db.operations.count()).toBe(0);

      const sauvegarde = sauvegardeClaire(await lireFichierSauvegarde(blob));
      await restaurerSauvegarde(sauvegarde, { instantaneAvant: false });

      const apres = await contenuBase();
      for (const t of TABLES_SAUVEGARDEES) {
        if (t === 'audit' || t === 'parametres' || t === 'piecesJointes') continue;
        if (t === 'outbox') {
          // Les entrées d'audit de l'outbox suivent le journal (la restauration en ajoute une).
          const sansAudit = (l: unknown) => (l as { entite: string }[]).filter((o) => o.entite !== 'audit');
          expect(sansAudit(apres[t]), t).toEqual(sansAudit(avant[t]));
          continue;
        }
        expect(apres[t], t).toEqual(avant[t]);
      }
      // Pièces jointes : métadonnées et octets identiques.
      const sansContenu = (l: unknown[]) => l.map((p) => ({ ...(p as object), contenu: undefined }));
      expect(sansContenu(apres.piecesJointes!)).toEqual(sansContenu(avant.piecesJointes!));
      expect(await octetsPieces()).toEqual(piecesAvant);
      // Audit : historique conservé + une entrée de restauration.
      expect(apres.audit!.slice(0, avant.audit!.length)).toEqual(avant.audit);
      expect(apres.audit!.at(-1)).toMatchObject({ action: 'restauration_sauvegarde', entite: 'systeme' });
      // Paramètres restaurés.
      expect(await lireParametres()).toMatchObject({ nomPoste: 'Caisse avant', toleranceEcartCentimes: 250, fraisDansBalance: { WU: 'frais' } });
    });
  }

  it('l’aperçu donne la date, le poste et les compteurs', async () => {
    await peupler();
    const { blob, meta } = await genererFichierSauvegarde({ format: 'json' });
    const apercu = apercuSauvegarde(sauvegardeClaire(await lireFichierSauvegarde(blob)));
    expect(apercu).toMatchObject({ creeLe: meta.creeLe, poste: 'Caisse avant', compteurs: { operations: 3, depots: 1, piecesJointes: 1 } });
  });

  it('le ZIP contient donnees.json et les pièces jointes en fichiers', async () => {
    await peupler();
    const { blob } = await genererFichierSauvegarde({ format: 'zip' });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const noms = Object.keys(zip.files);
    expect(noms).toContain('donnees.json');
    const piece = noms.find((n) => n.startsWith('pieces-jointes/') && !zip.files[n]!.dir);
    expect(piece).toMatch(/^pieces-jointes\/[0-9a-f-]+-piece-jointe$/);
    expect(Array.from(await zip.file(piece!)!.async('uint8array'))).toEqual(Array.from(OCTETS_PNG));
    const donnees = JSON.parse(await zip.file('donnees.json')!.async('string')) as { meta: { format: string } };
    expect(donnees.meta.format).toBe(FORMAT_SAUVEGARDE);
  });
});

describe('sécurité de la sauvegarde', () => {
  it('n’exporte jamais le hachage du PIN et conserve le verrouillage de l’appareil à la restauration', async () => {
    await peupler();
    await activerPin('86420');
    const pinAvant = (await lireParametres()).verrouillage.pin;
    const { blob } = await genererFichierSauvegarde({ format: 'json' });
    const texte = await blob.text();
    expect(texte).not.toContain(pinAvant!.hachage);
    expect(texte).not.toContain(pinAvant!.sel);

    await restaurerSauvegarde(sauvegardeClaire(await lireFichierSauvegarde(blob)), { instantaneAvant: false });
    expect((await lireParametres()).verrouillage.pin).toEqual(pinAvant);
  });

  it('conserve les instantanés locaux lors d’une restauration', async () => {
    await peupler();
    await db.instantanes.add({ id: 'manuel-1', creeLe: '2026-11-30T10:00:00.000Z', jour: '2026-11-30', formatVersion: 1, tailleOctets: 2, contenu: '{}' });
    const { blob } = await genererFichierSauvegarde({ format: 'json' });
    await restaurerSauvegarde(sauvegardeClaire(await lireFichierSauvegarde(blob)), { instantaneAvant: false });
    expect(await db.instantanes.get('manuel-1')).toBeDefined();
  });

  it('crée un instantané de sécurité avant de remplacer les données', async () => {
    await peupler();
    const { blob } = await genererFichierSauvegarde({ format: 'json' });
    await restaurerSauvegarde(sauvegardeClaire(await lireFichierSauvegarde(blob)));
    const ids = await db.instantanes.toCollection().primaryKeys();
    expect(ids.some((id) => String(id).startsWith('avant-restauration'))).toBe(true);
  });
});

describe('sauvegardes chiffrées', () => {
  for (const format of ['json', 'zip'] as const) {
    it(`aller-retour ${format.toUpperCase()} chiffré avec le bon mot de passe ; refus avec un mauvais`, async () => {
      await peupler();
      const piecesAvant = await octetsPieces();
      const { blob, nomFichier } = await genererFichierSauvegarde({ format, motDePasse: 'cheval agrafe batterie' });
      expect(nomFichier).toMatch(/^sauvegarde-chiffree_.*\.json$/);
      expect(await blob.text()).not.toContain('Aminata');

      const lu = await lireFichierSauvegarde(blob);
      expect(lu.chiffre).toBe(true);
      if (!lu.chiffre) return;
      await expect(dechiffrerFichierSauvegarde(lu.enveloppe, 'mauvais mot de passe')).rejects.toBeInstanceOf(ErreurDechiffrement);

      const sauvegarde = await dechiffrerFichierSauvegarde(lu.enveloppe, 'cheval agrafe batterie');
      await viderBase();
      await restaurerSauvegarde(sauvegarde, { instantaneAvant: false });
      expect(await db.operations.count()).toBe(3);
      expect(await octetsPieces()).toEqual(piecesAvant);
    });
  }
});

describe('fichiers invalides', () => {
  async function refuse(fichier: Blob, motif: RegExp): Promise<void> {
    const promesse = lireFichierSauvegarde(fichier);
    await expect(promesse).rejects.toBeInstanceOf(ErreurMetier);
    await expect(lireFichierSauvegarde(fichier)).rejects.toThrow(motif);
  }

  it('refuse une archive de plus de 200 Mo sans la lire', async () => {
    let lu = false;
    const enorme = {
      size: TAILLE_MAX_SAUVEGARDE_OCTETS + 1,
      type: 'application/zip',
      arrayBuffer: () => {
        lu = true;
        return Promise.resolve(new ArrayBuffer(0));
      },
    } as unknown as Blob;
    await expect(lireFichierSauvegarde(enorme)).rejects.toBeInstanceOf(ErreurMetier);
    await expect(lireFichierSauvegarde(enorme)).rejects.toThrow(/trop volumineux.*200\sMo/i);
    expect(lu).toBe(false);
    // La limite elle-même est acceptée.
    expect(TAILLE_MAX_SAUVEGARDE_OCTETS).toBe(200 * 1024 * 1024);
  });

  it('refuse un fichier qui n’est ni JSON ni ZIP', async () => {
    await refuse(new Blob([new Uint8Array([0, 1, 2, 3, 4, 5])]), /illisible/i);
    await refuse(new Blob(['{ pas du json']), /illisible/i);
  });

  it('refuse un JSON qui n’est pas une sauvegarde Compta-Transfert', async () => {
    await refuse(fichierJson({ bonjour: 'monde' }), /n’est pas une sauvegarde/i);
  });

  it('refuse une version de format inconnue', async () => {
    await peupler();
    const { blob } = await genererFichierSauvegarde({ format: 'json' });
    const objet = JSON.parse(await blob.text()) as { meta: Record<string, unknown> };
    objet.meta.versionFormat = 99;
    await refuse(fichierJson(objet), /version 99/i);
  });

  it('refuse un enregistrement invalide en indiquant la table et le numéro', async () => {
    await peupler();
    const { blob } = await genererFichierSauvegarde({ format: 'json' });
    const objet = JSON.parse(await blob.text()) as { tables: { operations: Record<string, unknown>[] } };
    objet.tables.operations[1]!.montantCentimes = -5;
    await refuse(fichierJson(objet), /Opérations.*n° 2.*montantCentimes/);
  });

  it('refuse une sauvegarde tronquée (compteurs incohérents)', async () => {
    await peupler();
    const { blob } = await genererFichierSauvegarde({ format: 'json' });
    const objet = JSON.parse(await blob.text()) as { tables: { operations: unknown[] } };
    objet.tables.operations.pop();
    await refuse(fichierJson(objet), /incomplète/i);
  });

  it('refuse un ZIP corrompu ou sans donnees.json', async () => {
    await peupler();
    const { blob } = await genererFichierSauvegarde({ format: 'zip' });
    const octets = new Uint8Array(await blob.arrayBuffer());
    await refuse(new Blob([octets.slice(0, Math.floor(octets.length / 2))]), /illisible|corrompu/i);
    const vide = new JSZip();
    vide.file('autre.txt', 'x');
    await refuse(new Blob([(await vide.generateAsync({ type: 'uint8array' })) as Uint8Array<ArrayBuffer>]), /donnees\.json/);
  });

  it('refuse une pièce jointe dont le fichier manque dans le ZIP', async () => {
    await peupler();
    const { blob } = await genererFichierSauvegarde({ format: 'zip' });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    for (const nom of Object.keys(zip.files)) if (nom.startsWith('pieces-jointes/')) zip.remove(nom);
    await refuse(new Blob([(await zip.generateAsync({ type: 'uint8array' })) as Uint8Array<ArrayBuffer>]), /pièce jointe/i);
  });

  it('une restauration refusée ne modifie pas la base', async () => {
    await peupler();
    const avant = await db.operations.count();
    await expect(lireFichierSauvegarde(fichierJson({ meta: { format: FORMAT_SAUVEGARDE } }))).rejects.toBeInstanceOf(ErreurMetier);
    expect(await db.operations.count()).toBe(avant);
  });
});

describe('date de dernière sauvegarde', () => {
  it('enregistre la date et trace l’action « sauvegarde »', async () => {
    await peupler();
    const { meta } = await genererFichierSauvegarde({ format: 'zip', motDePasse: 'cheval agrafe batterie' });
    await enregistrerSauvegardeEffectuee(meta, { format: 'zip', chiffre: true });
    expect((await lireParametres()).derniereSauvegardeLe).toBe(meta.creeLe);
    const derniere = (await db.audit.toArray()).at(-1);
    expect(derniere).toMatchObject({ action: 'sauvegarde', resume: expect.stringMatching(/ZIP chiffrée/) as string });
  });
});
