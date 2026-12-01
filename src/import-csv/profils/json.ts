/**
 * Export / import d'un profil au format JSON (partage entre postes, sauvegarde d'un format).
 *
 * Format : `{ "format": "compta-transfert/profil-import", "version": 1, "profil": { … } }`.
 * Un profil « nu » (sans enveloppe) est aussi accepté. L'identité (id, dates) n'est jamais
 * exportée : un profil importé est toujours un nouveau profil de l'utilisateur.
 */
import { messagesErreurZod, schemaProfilImport } from '@/domaine/schemas';
import type { ProfilImport } from '@/domaine/types';
import { normaliserTexteRecherche } from '@/domaine/texte';
import type { DonneesProfil } from '@/donnees/profilsImport';

export const FORMAT_PROFIL_JSON = 'compta-transfert/profil-import';
export const VERSION_FORMAT_PROFIL_JSON = 1;

const schemaDonneesProfil = schemaProfilImport.omit({ id: true, creeLe: true, modifieLe: true, predefini: true });

export type ResultatLectureProfil = { ok: true; donnees: DonneesProfil } | { ok: false; erreurs: string[] };

/** Texte JSON (indenté) d'un profil, prêt à télécharger. */
export function exporterProfilJson(profil: ProfilImport): string {
  const { id: _id, creeLe: _creeLe, modifieLe: _modifieLe, predefini: _predefini, ...donnees } = profil;
  return `${JSON.stringify({ format: FORMAT_PROFIL_JSON, version: VERSION_FORMAT_PROFIL_JSON, profil: donnees }, null, 2)}\n`;
}

function estObjet(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Lit et valide (Zod) un profil exporté. */
export function lireProfilJson(texte: string): ResultatLectureProfil {
  let brut: unknown;
  try {
    brut = JSON.parse(texte);
  } catch {
    return { ok: false, erreurs: ['Le fichier n’est pas un JSON valide.'] };
  }
  const contenu = estObjet(brut) && brut.format === FORMAT_PROFIL_JSON ? brut.profil : brut;
  const verification = schemaDonneesProfil.safeParse(contenu);
  if (!verification.success) return { ok: false, erreurs: messagesErreurZod(verification.error) };
  return { ok: true, donnees: { ...verification.data, predefini: false } };
}

/** « profil-import-releve-ria-boutique.json ». */
export function nomFichierProfil(profil: Pick<ProfilImport, 'nom'>): string {
  const slug = normaliserTexteRecherche(profil.nom)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `profil-import-${slug || 'sans-nom'}.json`;
}
