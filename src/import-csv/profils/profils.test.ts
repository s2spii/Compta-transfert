import { describe, expect, it } from 'vitest';
import { schemaProfilImport } from '@/domaine/schemas';
import type { ProfilImport } from '@/domaine/types';
import { exporterProfilJson, lireProfilJson, nomFichierProfil } from './json';
import { reconnaitreProfil } from './detection';
import {
  configurationDepuisProfil,
  donneesPourDuplication,
  estProfilPredefini,
  fusionnerProfils,
  ID_PROFIL_GENERIQUE,
  PROFILS_PREDEFINIS,
  profilVide,
} from './registre';

const profilUtilisateur = (modifs: Partial<ProfilImport> = {}): ProfilImport => ({
  ...PROFILS_PREDEFINIS[0]!,
  id: 'u-1',
  nom: 'Mon relevé',
  predefini: false,
  operateur: 'RIA',
  mapping: { date: 'Jour', montant: 'Somme', mtcn: 'Code' },
  ...modifs,
});

describe('profils prédéfinis', () => {
  it('sont valides, marqués prédéfinis, avec des identifiants uniques', () => {
    expect(PROFILS_PREDEFINIS.length).toBeGreaterThanOrEqual(4);
    expect(new Set(PROFILS_PREDEFINIS.map((p) => p.id)).size).toBe(PROFILS_PREDEFINIS.length);
    for (const p of PROFILS_PREDEFINIS) {
      expect(schemaProfilImport.safeParse(p).success).toBe(true);
      expect(p.predefini).toBe(true);
      expect(estProfilPredefini(p.id)).toBe(true);
    }
  });

  it('commencent par le profil générique, suivi des gabarits opérateurs marqués « hypothèse »', () => {
    expect(PROFILS_PREDEFINIS[0]?.id).toBe(ID_PROFIL_GENERIQUE);
    const gabarits = PROFILS_PREDEFINIS.filter((p) => p.operateur !== null);
    expect(gabarits.map((p) => p.operateur).sort()).toEqual(['MG', 'RIA', 'WU']);
    for (const g of gabarits) expect(g.description).toMatch(/hypothèse à ajuster dès réception d’un fichier réel/i);
  });
});

describe('fusionnerProfils', () => {
  it('place les prédéfinis d’abord puis les profils de l’utilisateur par ordre alphabétique', () => {
    const fusion = fusionnerProfils([profilUtilisateur({ id: 'b', nom: 'Zèbre' }), profilUtilisateur({ id: 'a', nom: 'Épicerie' })]);
    expect(fusion.slice(0, PROFILS_PREDEFINIS.length)).toEqual(PROFILS_PREDEFINIS);
    expect(fusion.slice(PROFILS_PREDEFINIS.length).map((p) => p.nom)).toEqual(['Épicerie', 'Zèbre']);
  });

  it('la version livrée d’un profil prédéfini l’emporte sur une copie en base', () => {
    const fusion = fusionnerProfils([{ ...PROFILS_PREDEFINIS[0]!, nom: 'Ancienne version' }]);
    expect(fusion.filter((p) => p.id === ID_PROFIL_GENERIQUE)).toEqual([PROFILS_PREDEFINIS[0]]);
  });
});

describe('duplication et profil vide', () => {
  it('duplique un profil sous un nom libre, non prédéfini', () => {
    const copie = donneesPourDuplication(PROFILS_PREDEFINIS[0]!, ['Copie de Générique (FR)']);
    expect(copie.nom).toBe('Copie de Générique (FR) (2)');
    expect(copie.predefini).toBe(false);
    expect(copie).not.toHaveProperty('id');
    expect(copie).not.toHaveProperty('creeLe');
  });

  it('le profil vide est valide une fois nommé', () => {
    const vide = profilVide();
    expect(schemaProfilImport.safeParse({ ...vide, nom: 'X', id: 'x', creeLe: '2026-12-01T00:00:00.000Z', modifieLe: '2026-12-01T00:00:00.000Z' }).success).toBe(true);
  });

  it('extrait la configuration d’un profil', () => {
    const c = configurationDepuisProfil(profilUtilisateur());
    expect(c).not.toHaveProperty('nom');
    expect(c).toMatchObject({ operateur: 'RIA', mapping: { date: 'Jour', montant: 'Somme', mtcn: 'Code' } });
  });
});

describe('export / import JSON', () => {
  it('fait l’aller-retour d’un profil (sans identité ni statut prédéfini)', () => {
    const texte = exporterProfilJson(PROFILS_PREDEFINIS[1]!);
    const lu = lireProfilJson(texte);
    expect(lu.ok).toBe(true);
    if (!lu.ok) return;
    const { id: _id, creeLe: _c, modifieLe: _m, predefini: _p, ...attendu } = PROFILS_PREDEFINIS[1]!;
    expect(lu.donnees).toEqual({ ...attendu, predefini: false });
  });

  it('accepte un profil « nu » (sans enveloppe)', () => {
    const { id: _id, creeLe: _c, modifieLe: _m, ...nu } = profilUtilisateur();
    expect(lireProfilJson(JSON.stringify(nu)).ok).toBe(true);
  });

  it('refuse un texte qui n’est pas du JSON', () => {
    expect(lireProfilJson('pas du json')).toEqual({ ok: false, erreurs: ['Le fichier n’est pas un JSON valide.'] });
  });

  it('refuse un profil invalide avec des messages lisibles', () => {
    const r = lireProfilJson(JSON.stringify({ format: 'compta-transfert/profil-import', version: 1, profil: { nom: '', separateur: '#' } }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.erreurs.length).toBeGreaterThan(0);
    expect(r.erreurs.join(' ')).toMatch(/nom/);
  });

  it('propose un nom de fichier lisible', () => {
    expect(nomFichierProfil(profilUtilisateur({ nom: 'Relevé RIA — boutique' }))).toBe('profil-import-releve-ria-boutique.json');
  });
});

describe('reconnaitreProfil', () => {
  it('reconnaît le profil dont les colonnes figurent dans le fichier', () => {
    const p = profilUtilisateur();
    const r = reconnaitreProfil(['Jour', 'Somme', 'Code', 'Autre'], [...PROFILS_PREDEFINIS, p]);
    expect(r).toMatchObject({ profil: { id: 'u-1' }, colonnesTrouvees: 3, colonnesAttendues: 3 });
  });

  it('ne reconnaît rien si trop de colonnes manquent ou sans date ni montant', () => {
    expect(reconnaitreProfil(['Jour', 'Autre'], [profilUtilisateur()])).toBeNull();
    expect(reconnaitreProfil(['Code', 'Somme'], [profilUtilisateur({ mapping: { mtcn: 'Code', montant: 'Somme' } })])).toBeNull();
  });

  it('ignore les profils sans en-tête', () => {
    expect(reconnaitreProfil(['Jour', 'Somme', 'Code'], [profilUtilisateur({ aEntete: false })])).toBeNull();
  });
});
