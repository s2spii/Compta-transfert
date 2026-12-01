// @vitest-environment node
/**
 * Revue K (défaut n° 1, D-16) : un justificatif d'un type accepté AVANT la liste blanche (D-19.3 :
 * `image/gif`, `image/bmp`…) restait en base, mais rendait toute sauvegarde de l'appareil
 * impossible à restaurer (refus du fichier entier). Arbitrage : à la restauration, une pièce
 * jointe hors liste blanche est acceptée et RETYPÉE `application/octet-stream` (téléchargement
 * seul, jamais affichée ni ouverte) ; l'export et l'aperçu de restauration le signalent.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { estTypeMimeAutorise, TYPE_MIME_TELECHARGEMENT_SEUL } from '@/domaine/schemas';
import { db, viderBase } from '@/donnees/db';
import { creerDepot } from '@/donnees/depots';
import { preparerPieceJointe } from '@/donnees/piecesJointes';
import { genererFichierSauvegarde } from './export';
import { compterPiecesTelechargementSeul } from './format';
import { lireFichierSauvegarde, type FichierSauvegarde } from './lecture';
import { restaurerSauvegarde } from './restauration';

const OCTETS_GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2, 3]);

function claire(f: FichierSauvegarde) {
  if (f.chiffre) throw new Error('fichier chiffré inattendu');
  return f.sauvegarde;
}

/** Dépôt réel avec un justificatif GIF tel qu'accepté avant la liste blanche (`image/*`). */
async function depotAvecGif(): Promise<string> {
  const depot = await creerDepot({
    dateHeure: '2026-11-30T16:30:00.000Z',
    montantCentimes: 50_000,
    repartition: [{ operateur: 'WU', montantCentimes: 50_000 }],
  });
  await db.piecesJointes.add({
    id: 'pj-gif',
    nom: 'bordereau.gif',
    typeMime: 'image/gif',
    tailleOctets: OCTETS_GIF.length,
    contenu: new Blob([OCTETS_GIF], { type: 'image/gif' }),
    creeLe: '2026-11-30T16:30:00.000Z',
  });
  await db.depots.update(depot.id, { pieceJointeId: 'pj-gif' });
  return depot.id;
}

beforeEach(async () => {
  await viderBase();
});

describe('justificatif hérité hors liste blanche (défaut n° 1)', () => {
  for (const format of ['zip', 'json'] as const) {
    it(`une sauvegarde ${format.toUpperCase()} qui le contient se restaure ; la pièce est retypée en téléchargement seul`, async () => {
      const idDepot = await depotAvecGif();

      const fichier = await genererFichierSauvegarde({ format });
      // L'export signale la pièce qui ne sera disponible qu'en téléchargement après restauration.
      expect(fichier.piecesTelechargementSeul).toBe(1);

      const sauvegarde = claire(await lireFichierSauvegarde(fichier.blob));
      const [piece] = sauvegarde.tables.piecesJointes;
      expect(piece).toMatchObject({ id: 'pj-gif', nom: 'bordereau.gif', typeMime: TYPE_MIME_TELECHARGEMENT_SEUL, tailleOctets: OCTETS_GIF.length });
      expect(piece!.contenu.type).toBe(TYPE_MIME_TELECHARGEMENT_SEUL);
      expect(sauvegarde.piecesRetypees).toEqual([{ id: 'pj-gif', nom: 'bordereau.gif', typeMimeOrigine: 'image/gif' }]);
      // L'aperçu de restauration peut l'annoncer.
      expect(compterPiecesTelechargementSeul(sauvegarde.tables.piecesJointes)).toBe(1);

      await viderBase();
      await restaurerSauvegarde(sauvegarde, { instantaneAvant: false });

      const restauree = await db.piecesJointes.get('pj-gif');
      expect(restauree?.typeMime).toBe(TYPE_MIME_TELECHARGEMENT_SEUL);
      expect(new Uint8Array(await restauree!.contenu.arrayBuffer())).toEqual(OCTETS_GIF);
      expect((await db.depots.get(idDepot))?.pieceJointeId).toBe('pj-gif');
      // La restauration trace le retypage (type d'origine compris).
      const entree = (await db.audit.where('action').equals('restauration_sauvegarde').toArray())[0]!;
      expect(entree.resume).toMatch(/1 justificatif.*téléchargement seulement/);
      expect(entree.apres).toMatchObject({ piecesRetypees: [{ id: 'pj-gif', typeMimeOrigine: 'image/gif' }] });
    });
  }

  it('une pièce déjà retypée se sauvegarde et se restaure à nouveau, sans nouveau retypage', async () => {
    await depotAvecGif();
    const premiere = claire(await lireFichierSauvegarde((await genererFichierSauvegarde({ format: 'json' })).blob));
    await viderBase();
    await restaurerSauvegarde(premiere, { instantaneAvant: false });

    const seconde = await genererFichierSauvegarde({ format: 'zip' });
    expect(seconde.piecesTelechargementSeul).toBe(1);
    const relue = claire(await lireFichierSauvegarde(seconde.blob));
    expect(relue.tables.piecesJointes[0]?.typeMime).toBe(TYPE_MIME_TELECHARGEMENT_SEUL);
    expect(relue.piecesRetypees ?? []).toEqual([]);
  });

  it('une sauvegarde sans pièce hors liste ne signale rien', async () => {
    await creerDepot(
      { dateHeure: '2026-11-30T16:30:00.000Z', montantCentimes: 1_000, repartition: [{ operateur: 'RIA', montantCentimes: 1_000 }] },
      { pieceJointe: new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }) },
    );
    const fichier = await genererFichierSauvegarde({ format: 'json' });
    expect(fichier.piecesTelechargementSeul).toBe(0);
    const sauvegarde = claire(await lireFichierSauvegarde(fichier.blob));
    expect(sauvegarde.tables.piecesJointes[0]?.typeMime).toBe('image/jpeg');
    expect(sauvegarde.piecesRetypees ?? []).toEqual([]);
  });

  it('la saisie, elle, refuse toujours un fichier hors liste, même « application/octet-stream »', () => {
    expect(estTypeMimeAutorise(TYPE_MIME_TELECHARGEMENT_SEUL)).toBe(false);
    for (const type of [TYPE_MIME_TELECHARGEMENT_SEUL, 'image/gif', '']) {
      expect(() => preparerPieceJointe(new Blob([OCTETS_GIF], { type }), 'piece')).toThrow(/JPEG, PNG, WebP, HEIC.*PDF/);
    }
  });
});
