// @vitest-environment node
/**
 * Revue #19 : la date de dernière sauvegarde n'est mise à jour que si le fichier a vraiment été
 * écrit (sélecteur d'enregistrement), ou après confirmation de l'utilisateur (téléchargement).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, viderBase } from '@/donnees/db';
import { creerOperation } from '@/donnees/operations';
import { lireParametres } from '@/donnees/parametres';
import { enregistrerSauvegardeEffectuee, exporterSauvegarde, type SelecteurEnregistrement } from './export';

function selecteurQuiEcrit(contenus: Blob[]): SelecteurEnregistrement {
  return () =>
    Promise.resolve({
      createWritable: () =>
        Promise.resolve({
          write: (b: Blob) => {
            contenus.push(b);
            return Promise.resolve();
          },
          close: () => Promise.resolve(),
          abort: () => Promise.resolve(),
        }),
    });
}

function erreurDom(nom: string): Error {
  const e = new Error(nom);
  e.name = nom;
  return e;
}

beforeEach(async () => {
  await viderBase();
  await creerOperation({ dateHeure: '2026-11-30T10:00:00.000Z', operateur: 'WU', type: 'ENVOI', montantCentimes: 10_000 });
});

describe('exporterSauvegarde (revue #19)', () => {
  it('écrit le fichier choisi puis seulement enregistre la date et l’audit', async () => {
    const contenus: Blob[] = [];
    const telecharger = vi.fn();
    const resultat = await exporterSauvegarde({ format: 'json' }, { selecteur: selecteurQuiEcrit(contenus), telecharger });
    expect(resultat.statut).toBe('enregistree');
    expect(contenus).toHaveLength(1);
    expect(JSON.parse(await contenus[0]!.text())).toMatchObject({ meta: { format: 'compta-transfert-sauvegarde' } });
    expect(telecharger).not.toHaveBeenCalled();
    expect((await lireParametres()).derniereSauvegardeLe).toBe(resultat.statut === 'enregistree' ? resultat.fichier.meta.creeLe : null);
    expect((await db.audit.toArray()).at(-1)).toMatchObject({ action: 'sauvegarde' });
  });

  it('n’enregistre pas la date si l’écriture échoue (disque plein, fichier verrouillé…)', async () => {
    const selecteur: SelecteurEnregistrement = () =>
      Promise.resolve({
        createWritable: () =>
          Promise.resolve({ write: () => Promise.reject(erreurDom('QuotaExceededError')), close: () => Promise.resolve(), abort: () => Promise.resolve() }),
      });
    await expect(exporterSauvegarde({ format: 'json' }, { selecteur, telecharger: vi.fn() })).rejects.toThrow();
    expect((await lireParametres()).derniereSauvegardeLe).toBeNull();
  });

  it('ne fait rien si l’utilisateur ferme le sélecteur', async () => {
    const telecharger = vi.fn();
    const resultat = await exporterSauvegarde({ format: 'zip' }, { selecteur: () => Promise.reject(erreurDom('AbortError')), telecharger });
    expect(resultat).toEqual({ statut: 'annulee' });
    expect(telecharger).not.toHaveBeenCalled();
    expect((await lireParametres()).derniereSauvegardeLe).toBeNull();
  });

  it('sans sélecteur : téléchargement, date mise à jour seulement après confirmation', async () => {
    const telecharger = vi.fn();
    const resultat = await exporterSauvegarde({ format: 'json' }, { selecteur: null, telecharger });
    expect(resultat.statut).toBe('telechargee');
    expect(telecharger).toHaveBeenCalledTimes(1);
    expect((await lireParametres()).derniereSauvegardeLe).toBeNull();
    if (resultat.statut !== 'telechargee') throw new Error('téléchargement attendu');
    await enregistrerSauvegardeEffectuee(resultat.fichier.meta, { format: 'json', chiffre: false });
    expect((await lireParametres()).derniereSauvegardeLe).toBe(resultat.fichier.meta.creeLe);
  });

  it('sélecteur refusé par le navigateur (activation expirée) : repli sur le téléchargement', async () => {
    const telecharger = vi.fn();
    const resultat = await exporterSauvegarde({ format: 'json' }, { selecteur: () => Promise.reject(erreurDom('SecurityError')), telecharger });
    expect(resultat.statut).toBe('telechargee');
    expect(telecharger).toHaveBeenCalledTimes(1);
    expect((await lireParametres()).derniereSauvegardeLe).toBeNull();
  });
});
