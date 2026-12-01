/**
 * Registre des profils d'import (D-09).
 *
 * - Profils PRÉDÉFINIS : un fichier par profil dans `./predefinis/` (export par défaut), chargé
 *   AUTOMATIQUEMENT : ajouter un format livré = ajouter un fichier, sans toucher au moteur.
 *   Ils vivent dans le code (lecture seule, toujours à jour) et ne sont pas écrits en base.
 * - Profils de l'UTILISATEUR : table `profilsImport` (repository `donnees/profilsImport.ts`).
 *
 * `fusionnerProfils` présente les deux ensembles dans une seule liste.
 */
import { schemaProfilImport } from '@/domaine/schemas';
import type { ProfilImport } from '@/domaine/types';
import type { DonneesProfil } from '@/donnees/profilsImport';
import type { ConfigurationImport } from '../types';

/** Contenu d'un fichier de `./predefinis/` : un profil sans dates, avec un rang d'affichage. */
export type DefinitionProfilPredefini = Omit<ProfilImport, 'creeLe' | 'modifieLe' | 'predefini'> & {
  /** Rang d'affichage (0 = en tête). */
  ordre: number;
};

/** Date fixe des profils livrés (ils ne sont pas écrits en base). */
const DATE_PROFILS_LIVRES = '2026-12-01T00:00:00.000Z';

export const ID_PROFIL_GENERIQUE = 'predefini-generique-fr';

const modules = import.meta.glob<{ default: DefinitionProfilPredefini }>('./predefinis/*.ts', { eager: true });

function construirePredefinis(): ProfilImport[] {
  return Object.values(modules)
    .map((m) => m.default)
    .sort((a, b) => a.ordre - b.ordre || a.nom.localeCompare(b.nom, 'fr'))
    .map(({ ordre: _ordre, ...definition }) =>
      schemaProfilImport.parse({ ...definition, predefini: true, creeLe: DATE_PROFILS_LIVRES, modifieLe: DATE_PROFILS_LIVRES }),
    );
}

/** Profils livrés avec l'application, dans leur ordre d'affichage. */
export const PROFILS_PREDEFINIS: readonly ProfilImport[] = Object.freeze(construirePredefinis());

const IDS_PREDEFINIS = new Set(PROFILS_PREDEFINIS.map((p) => p.id));

export function estProfilPredefini(id: string): boolean {
  return IDS_PREDEFINIS.has(id);
}

/** Prédéfinis d'abord, puis profils de l'utilisateur par ordre alphabétique (la version livrée l'emporte). */
export function fusionnerProfils(utilisateur: readonly ProfilImport[], predefinis: readonly ProfilImport[] = PROFILS_PREDEFINIS): ProfilImport[] {
  const ids = new Set(predefinis.map((p) => p.id));
  const propres = utilisateur.filter((p) => !ids.has(p.id)).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  return [...predefinis, ...propres];
}

/** Données d'une copie modifiable (« Copie de … », nom unique, jamais prédéfinie). */
export function donneesPourDuplication(profil: ProfilImport, nomsExistants: readonly string[]): DonneesProfil {
  const { id: _id, creeLe: _creeLe, modifieLe: _modifieLe, ...donnees } = profil;
  const pris = new Set(nomsExistants.map((n) => n.toLocaleLowerCase('fr')));
  const base = `Copie de ${profil.nom}`.slice(0, 90);
  let nom = base;
  for (let i = 2; pris.has(nom.toLocaleLowerCase('fr')); i++) nom = `${base} (${i})`;
  return { ...donnees, nom, predefini: false };
}

/** Point de départ d'un nouveau profil (détection automatique, en-tête, format français). */
export function profilVide(): DonneesProfil {
  return {
    nom: '',
    operateur: null,
    encodage: 'auto',
    separateur: 'auto',
    lignesAIgnorer: 0,
    aEntete: true,
    mapping: {},
    formatDate: 'dd/MM/yyyy HH:mm',
    separateurDecimal: 'auto',
    valeursType: { ENVOI: [], RECEPTION: [] },
    typeSelonSigne: false,
    valeursParDefaut: { devise: 'EUR' },
    version: 1,
    predefini: false,
  };
}

/** Réglages d'import décrits par un profil. */
export function configurationDepuisProfil(profil: ConfigurationImport): ConfigurationImport {
  return {
    operateur: profil.operateur,
    encodage: profil.encodage,
    separateur: profil.separateur,
    lignesAIgnorer: profil.lignesAIgnorer,
    aEntete: profil.aEntete,
    mapping: { ...profil.mapping },
    formatDate: profil.formatDate,
    separateurDecimal: profil.separateurDecimal,
    valeursType: { ENVOI: [...profil.valeursType.ENVOI], RECEPTION: [...profil.valeursType.RECEPTION] },
    typeSelonSigne: profil.typeSelonSigne,
    ...(profil.valeursOperateur ? { valeursOperateur: structuredClone(profil.valeursOperateur) } : {}),
    valeursParDefaut: { ...profil.valeursParDefaut },
  };
}
