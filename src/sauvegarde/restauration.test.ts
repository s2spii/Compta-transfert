// @vitest-environment node
/**
 * Restauration : non-régressions de la revue de code.
 * - #9  : le journal d'audit local est conservé (append-only) et fusionné avec celui de la sauvegarde ;
 *         l'entrée de restauration trace l'empreinte SHA-256 du fichier et les compteurs avant/après ;
 *         les instantanés « avant restauration » ne sont pas emportés par la rotation quotidienne.
 * - #10 : champs dérivés vérifiés / recalculés, montants bornés.
 * - #17 : pièces jointes limitées à une liste blanche de types.
 * - Compatibilité : une sauvegarde au format v1 (sans les champs ajoutés depuis) se restaure.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { recapJournee } from '@/domaine/calculs/journee';
import { MONTANT_MAX_CENTIMES } from '@/domaine/montants';
import { parametresParDefaut } from '@/domaine/parametres';
import { journaliser } from '@/donnees/audit';
import { db, viderBase } from '@/donnees/db';
import { ErreurMetier } from '@/donnees/erreurs';
import { creerOperation } from '@/donnees/operations';
import { lireParametres } from '@/donnees/parametres';
import { genererFichierSauvegarde } from './export';
import { FORMAT_SAUVEGARDE } from './format';
import { creerInstantane, instantaneSiNecessaire, listerInstantanes, NOMBRE_INSTANTANES_AVANT_RESTAURATION } from './instantanes';
import { lireFichierSauvegarde, type FichierSauvegarde } from './lecture';
import { restaurerInstantane, restaurerSauvegarde } from './restauration';

function claire(f: FichierSauvegarde) {
  if (f.chiffre) throw new Error('fichier chiffré inattendu');
  return f.sauvegarde;
}

function fichierJson(objet: unknown): Blob {
  return new Blob([JSON.stringify(objet)], { type: 'application/json' });
}

async function sha256(blob: Blob): Promise<string> {
  const empreinte = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(empreinte), (o) => o.toString(16).padStart(2, '0')).join('');
}

async function uneOperation(montantCentimes = 10_000, dateHeure = '2026-11-30T10:00:00.000Z') {
  return creerOperation({ dateHeure, operateur: 'WU', type: 'ENVOI', montantCentimes });
}

type DocumentModifiable = { meta: Record<string, unknown>; tables: Record<string, Record<string, unknown>[]> };

async function documentExporte(): Promise<DocumentModifiable> {
  const { blob } = await genererFichierSauvegarde({ format: 'json' });
  return JSON.parse(await blob.text()) as DocumentModifiable;
}

beforeEach(async () => {
  await viderBase();
});

// ─── #9 : journal d'audit ───────────────────────────────────────────────────

describe('restauration et journal d’audit (#9)', () => {
  it('conserve les entrées d’audit locales postérieures à la sauvegarde', async () => {
    await uneOperation();
    const { blob } = await genererFichierSauvegarde({ format: 'json' });
    // Activité après la sauvegarde : elle doit rester tracée après la restauration.
    await uneOperation(77_700);
    await journaliser({ action: 'export', entite: 'systeme', resume: 'Export après la sauvegarde' });
    const auditAvant = await db.audit.toArray();

    await restaurerSauvegarde(claire(await lireFichierSauvegarde(blob)), { instantaneAvant: false });

    const auditApres = await db.audit.toArray();
    for (const entree of auditAvant) expect(auditApres).toContainEqual(entree);
    expect(auditApres.some((e) => e.resume === 'Export après la sauvegarde')).toBe(true);
    // Les données métier, elles, sont bien celles de la sauvegarde.
    expect(await db.operations.count()).toBe(1);
  });

  it('fusionne les entrées de la sauvegarde absentes localement, sans doublon', async () => {
    await uneOperation();
    const { blob } = await genererFichierSauvegarde({ format: 'json' });
    const auditSauvegarde = await db.audit.toArray();
    await viderBase();
    await journaliser({ action: 'export', entite: 'systeme', resume: 'Entrée locale' });

    await restaurerSauvegarde(claire(await lireFichierSauvegarde(blob)), { instantaneAvant: false });
    // Deuxième restauration du même fichier : aucune entrée en double.
    await restaurerSauvegarde(claire(await lireFichierSauvegarde(blob)), { instantaneAvant: false });

    const audit = await db.audit.toArray();
    for (const entree of auditSauvegarde) expect(audit.filter((e) => e.id === entree.id)).toEqual([entree]);
    expect(audit.filter((e) => e.resume === 'Entrée locale')).toHaveLength(1);
    expect(audit.filter((e) => e.action === 'restauration_sauvegarde')).toHaveLength(2);
    expect(new Set(audit.map((e) => e.id)).size).toBe(audit.length);
  });

  it('garde la version locale d’une entrée falsifiée dans la sauvegarde et le signale', async () => {
    await uneOperation();
    const document = await documentExporte();
    const locale = (await db.audit.toArray())[0]!;
    const falsifiee = document.tables.audit!.find((e) => e.id === locale.id)!;
    falsifiee.resume = 'Résumé falsifié';
    await restaurerSauvegarde(claire(await lireFichierSauvegarde(fichierJson(document))), { instantaneAvant: false });

    expect(await db.audit.get(locale.id)).toEqual(locale);
    const trace = (await db.audit.where('action').equals('restauration_sauvegarde').toArray()).at(-1)!;
    expect(trace.apres).toMatchObject({ entreesAuditDivergentes: 1 });
    expect(trace.resume).toMatch(/1 entrée du journal.*diffère/);
  });

  it('trace l’empreinte SHA-256 du fichier, sa date annoncée et les compteurs avant/après', async () => {
    await uneOperation();
    await uneOperation(20_000);
    const { blob, meta } = await genererFichierSauvegarde({ format: 'json' });
    await viderBase();
    await uneOperation(30_000);

    await restaurerSauvegarde(claire(await lireFichierSauvegarde(blob)), { instantaneAvant: false });

    const trace = (await db.audit.where('action').equals('restauration_sauvegarde').toArray()).at(-1)!;
    expect(trace.apres).toMatchObject({
      empreinteFichier: await sha256(blob),
      dateAnnoncee: meta.creeLe,
      compteursAvant: { operations: 1 },
      compteursApres: { operations: 2 },
    });
    expect(trace.resume).toContain((await sha256(blob)).slice(0, 12));
  });

  it('restaurer un instantané d’hier n’efface pas l’audit du jour', async () => {
    await uneOperation();
    const hier = await creerInstantane('quotidien', { maintenant: new Date('2026-11-30T20:00:00.000Z') });
    await uneOperation(55_500, '2026-12-01T09:00:00.000Z');
    const auditDuJour = (await db.audit.toArray()).at(-1)!;

    await restaurerInstantane(hier!.id);

    expect(await db.audit.get(auditDuJour.id)).toEqual(auditDuJour);
    const trace = (await db.audit.where('action').equals('restauration_sauvegarde').toArray()).at(-1)!;
    expect(trace.apres).toMatchObject({ empreinteFichier: expect.stringMatching(/^[0-9a-f]{64}$/) as string });
  });

  it('exclut les instantanés « avant restauration » de la rotation quotidienne (3 conservés à part)', async () => {
    await uneOperation();
    expect(NOMBRE_INSTANTANES_AVANT_RESTAURATION).toBe(3);
    const debut = Date.parse('2026-11-01T07:00:00.000Z');
    for (let i = 0; i < 4; i += 1) await creerInstantane('avant-restauration', { maintenant: new Date(debut + i * 3_600_000) });
    for (let j = 1; j <= 10; j += 1) await instantaneSiNecessaire(new Date(debut + j * 86_400_000));

    const liste = await listerInstantanes();
    const avantRestauration = liste.filter((i) => i.motif === 'avant-restauration');
    expect(avantRestauration).toHaveLength(3);
    // Les 3 plus récents (le premier, le plus ancien, est remplacé).
    expect(avantRestauration.map((i) => i.creeLe).sort()[0]).toBe(new Date(debut + 3_600_000).toISOString());
    expect(liste.filter((i) => i.motif === 'quotidien')).toHaveLength(7);
  });
});

// ─── #10 : champs dérivés et montants ───────────────────────────────────────

describe('restauration : champs dérivés et montants (#10)', () => {
  async function refuse(document: unknown, motif: RegExp): Promise<void> {
    await expect(lireFichierSauvegarde(fichierJson(document))).rejects.toBeInstanceOf(ErreurMetier);
    await expect(lireFichierSauvegarde(fichierJson(document))).rejects.toThrow(motif);
  }

  it('refuse un montant au-delà du maximum (balances et sommes protégées)', async () => {
    await uneOperation();
    const document = await documentExporte();
    document.tables.operations![0]!.montantCentimes = Number.MAX_SAFE_INTEGER;
    await refuse(document, /Opérations.*n° 1.*montantCentimes/);
    document.tables.operations![0]!.montantCentimes = MONTANT_MAX_CENTIMES;
    await expect(lireFichierSauvegarde(fichierJson(document))).resolves.toBeDefined();
  });

  it('refuse un frais ou une balance constatée hors bornes', async () => {
    await uneOperation();
    const document = await documentExporte();
    document.tables.operations![0]!.fraisCentimes = MONTANT_MAX_CENTIMES + 1;
    await refuse(document, /fraisCentimes/);
  });

  it('refuse une opération dont le jour ne correspond pas à la date', async () => {
    await uneOperation();
    const document = await documentExporte();
    document.tables.operations![0]!.jour = '2026-11-25';
    await refuse(document, /Opérations.*n° 1.*jour.*2026-11-25.*ne correspond pas/i);
  });

  it('refuse un dépôt dont le jour ne correspond pas à la date', async () => {
    await uneOperation();
    const document = await documentExporte();
    document.tables.depots = [
      {
        id: 'dep-1',
        creeLe: '2026-11-30T16:00:00.000Z',
        modifieLe: '2026-11-30T16:00:00.000Z',
        creePar: 'Caisse 1',
        modifiePar: 'Caisse 1',
        version: 1,
        supprimeLe: null,
        supprimePar: null,
        dateHeure: '2026-11-30T16:00:00.000Z',
        jour: '2026-11-29',
        montantCentimes: 5_000,
        devise: 'EUR',
        repartition: [{ operateur: 'WU', montantCentimes: 5_000 }],
        statut: 'valide',
      },
    ];
    (document.meta.compteurs as Record<string, number>).depots = 1;
    await refuse(document, /Dépôts.*n° 1.*jour/i);
  });

  it('normalise une date avec décalage horaire et recalcule empreinte et référence normalisée', async () => {
    const op = await creerOperation({ dateHeure: '2026-11-30T15:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 10_000, mtcn: '123-456' });
    const document = await documentExporte();
    const brut = document.tables.operations![0]!;
    brut.dateHeure = '2026-11-30T10:00:00-05:00';
    brut.empreinte = 'falsifiee';
    brut.refNormalisee = 'AUTRE';

    const sauvegarde = claire(await lireFichierSauvegarde(fichierJson(document)));
    await restaurerSauvegarde(sauvegarde, { instantaneAvant: false });

    const restauree = await db.operations.get(op.id);
    expect(restauree).toMatchObject({ dateHeure: '2026-11-30T15:00:00.000Z', jour: '2026-11-30', empreinte: op.empreinte, refNormalisee: '123456' });
    // L'index de référence fonctionne (détection des doublons forts).
    expect(await db.operations.where('[operateur+refNormalisee]').equals(['WU', '123456']).count()).toBe(1);
  });
});

// ─── #17 : types de pièces jointes ──────────────────────────────────────────

describe('restauration : types de pièces jointes (#17)', () => {
  // Revue K (D-16) : une pièce hors liste blanche ne fait plus refuser toute la sauvegarde ; elle est
  // retypée « téléchargement seul » : un SVG n'est donc jamais restauré comme image (ni exécuté).
  it('une pièce jointe SVG d’une sauvegarde est restaurée en téléchargement seul, jamais comme image', async () => {
    await uneOperation();
    const document = await documentExporte();
    const contenu = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    document.tables.piecesJointes = [
      {
        id: 'pj-1',
        nom: 'bordereau.svg',
        typeMime: 'image/svg+xml',
        tailleOctets: new TextEncoder().encode(contenu).length,
        creeLe: '2026-11-30T16:00:00.000Z',
        contenuBase64: Buffer.from(contenu).toString('base64'),
      },
    ];
    (document.meta.compteurs as Record<string, number>).piecesJointes = 1;
    const sauvegarde = claire(await lireFichierSauvegarde(fichierJson(document)));
    expect(sauvegarde.tables.piecesJointes[0]).toMatchObject({ id: 'pj-1', typeMime: 'application/octet-stream' });
    expect(sauvegarde.tables.piecesJointes[0]!.contenu.type).toBe('application/octet-stream');
    expect(sauvegarde.piecesRetypees).toEqual([{ id: 'pj-1', nom: 'bordereau.svg', typeMimeOrigine: 'image/svg+xml' }]);
    await restaurerSauvegarde(sauvegarde, { instantaneAvant: false });
    expect((await db.piecesJointes.get('pj-1'))?.typeMime).toBe('application/octet-stream');
  });

  it('refuse toujours une pièce jointe dont le type n’est pas une chaîne (fichier altéré)', async () => {
    await uneOperation();
    const document = await documentExporte();
    document.tables.piecesJointes = [
      { id: 'pj-1', nom: 'x.png', typeMime: 42, tailleOctets: 1, creeLe: '2026-11-30T16:00:00.000Z', contenuBase64: 'AA==' },
    ];
    (document.meta.compteurs as Record<string, number>).piecesJointes = 1;
    await expect(lireFichierSauvegarde(fichierJson(document))).rejects.toThrow(/Pièce jointe n° 1/);
  });
});

// ─── Compatibilité : sauvegarde au format v1 actuel ─────────────────────────

describe('compatibilité des sauvegardes v1', () => {
  it('restaure une sauvegarde v1 sans montants figés ni marque de démonstration', async () => {
    const meta = {
      creeLe: '2026-11-30T20:00:00.000Z',
      modifieLe: '2026-11-30T20:00:00.000Z',
      creePar: 'Caisse 1',
      modifiePar: 'Caisse 1',
      version: 1,
      supprimeLe: null,
      supprimePar: null,
    };
    // Document tel que produit par la version 0.1.0 (lot 3), avant les correctifs de la revue.
    const document = {
      meta: {
        format: FORMAT_SAUVEGARDE,
        versionFormat: 1,
        versionSchema: 1,
        versionApp: '0.1.0',
        creeLe: '2026-11-30T21:00:00.000Z',
        poste: 'Caisse 1',
        piecesJointes: 'integrees',
        compteurs: { operations: 2, depots: 1, piecesJointes: 0, journees: 1, importLots: 0, profilsImport: 0, audit: 1, outbox: 0, parametres: 1 },
      },
      tables: {
        operations: [
          { ...meta, id: 'op-a', dateHeure: '2026-11-29T09:00:00.000Z', jour: '2026-11-29', operateur: 'WU', type: 'ENVOI', montantCentimes: 50_000, devise: 'EUR', fraisCentimes: 900, commissionCentimes: 0, statut: 'validee', mtcn: '111-222-3333', empreinte: 'WU|ENVOI|50000|2026-11-29|1112223333', refNormalisee: '1112223333' },
          { ...meta, id: 'op-b', dateHeure: '2026-11-30T10:00:00.000Z', jour: '2026-11-30', operateur: 'RIA', type: 'RECEPTION', montantCentimes: 12_000, devise: 'EUR', fraisCentimes: 0, commissionCentimes: 0, statut: 'validee', empreinte: 'RIA|RECEPTION|12000|2026-11-30|', refNormalisee: '' },
        ],
        depots: [
          { ...meta, id: 'dep-a', dateHeure: '2026-11-29T16:00:00.000Z', jour: '2026-11-29', montantCentimes: 20_000, devise: 'EUR', repartition: [{ operateur: 'WU', montantCentimes: 20_000 }], statut: 'valide' },
        ],
        piecesJointes: [],
        journees: [
          {
            jour: '2026-11-29',
            statut: 'cloturee',
            balancesConstatees: { WU: 30_000 },
            clotureeLe: '2026-11-29T20:00:00.000Z',
            clotureePar: 'Caisse 1',
            historique: [{ action: 'cloture', le: '2026-11-29T20:00:00.000Z', par: 'Caisse 1' }],
            modifieLe: '2026-11-29T20:00:00.000Z',
            version: 1,
          },
        ],
        importLots: [],
        profilsImport: [],
        audit: [{ id: '2026-11-29T20:00:00.000Z_0000_abcdef12', horodatage: '2026-11-29T20:00:00.000Z', poste: 'Caisse 1', action: 'cloture', entite: 'journee', entiteId: '2026-11-29', resume: 'Clôture de la journée du 29/11/2026' }],
        outbox: [],
        parametres: [{ ...parametresParDefaut(), modifieLe: '2026-11-01T00:00:00.000Z' }],
      },
    };

    const sauvegarde = claire(await lireFichierSauvegarde(fichierJson(document)));
    await restaurerSauvegarde(sauvegarde, { instantaneAvant: false });

    expect(await db.operations.count()).toBe(2);
    const journee = await db.journees.get('2026-11-29');
    expect(journee).toMatchObject({ statut: 'cloturee', balancesConstatees: { WU: 30_000 } });
    expect(journee?.figee).toBeUndefined();
    // Journée clôturée sans montants figés : recalculée comme avant.
    const recap = recapJournee('2026-11-29', await db.operations.toArray(), await db.depots.toArray(), journee, await lireParametres());
    expect(recap.parOperateur.WU.clotureCalculeeCentimes).toBe(30_000);
    expect(recap.parOperateur.WU.ecartCentimes).toBe(0);
    expect(recap.figee).toBe(false);
  });
});
