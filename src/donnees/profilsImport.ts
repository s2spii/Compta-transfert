/**
 * Profils d'import CSV : CRUD de base (D-09). Le moteur d'import et les profils prédéfinis
 * sont gérés par `src/import-csv/`.
 */
import { schemaProfilImport } from '@/domaine/schemas';
import type { ProfilImport } from '@/domaine/types';
import { contexteEcriture, ecrireAudit, ecrireOutbox, genererId, TABLES_TRACE, validerOuLever } from './commun';
import { db } from './db';
import { ErreurEtatInvalide, ErreurIntrouvable } from './erreurs';

export type DonneesProfil = Omit<ProfilImport, 'id' | 'creeLe' | 'modifieLe'>;

const tables = () => [db.profilsImport, ...TABLES_TRACE()];

/** Crée un profil. `options.id` permet de fixer l'identifiant (profils prédéfinis). */
export async function creerProfil(donnees: DonneesProfil, options: { id?: string } = {}): Promise<ProfilImport> {
  return db.transaction('rw', tables(), async () => {
    const ctx = await contexteEcriture();
    const profil = validerOuLever(schemaProfilImport, {
      ...donnees,
      id: options.id ?? genererId(),
      creeLe: ctx.maintenant,
      modifieLe: ctx.maintenant,
    });
    await db.profilsImport.add(profil);
    await ecrireAudit(ctx, {
      action: 'creation',
      entite: 'profil_import',
      entiteId: profil.id,
      resume: `Création du profil d’import « ${profil.nom} »`,
      apres: profil,
    });
    await ecrireOutbox(ctx, 'profil_import', profil.id, 'upsert', profil.version);
    return profil;
  });
}

export async function modifierProfil(id: string, modifications: Partial<DonneesProfil>): Promise<ProfilImport> {
  return db.transaction('rw', tables(), async () => {
    const ctx = await contexteEcriture();
    const avant = await db.profilsImport.get(id);
    if (!avant) throw new ErreurIntrouvable('Profil d’import', id);
    const apres = validerOuLever(schemaProfilImport, { ...avant, ...modifications, id, creeLe: avant.creeLe, modifieLe: ctx.maintenant });
    await db.profilsImport.put(apres);
    await ecrireAudit(ctx, {
      action: 'modification',
      entite: 'profil_import',
      entiteId: id,
      resume: `Modification du profil d’import « ${apres.nom} »`,
      avant,
      apres,
    });
    await ecrireOutbox(ctx, 'profil_import', id, 'upsert', apres.version);
    return apres;
  });
}

/** Supprime définitivement un profil (refusé pour un profil prédéfini). */
export async function supprimerProfil(id: string): Promise<void> {
  await db.transaction('rw', tables(), async () => {
    const ctx = await contexteEcriture();
    const profil = await db.profilsImport.get(id);
    if (!profil) throw new ErreurIntrouvable('Profil d’import', id);
    if (profil.predefini) throw new ErreurEtatInvalide('Un profil prédéfini ne peut pas être supprimé (dupliquez-le pour l’adapter).');
    await db.profilsImport.delete(id);
    await ecrireAudit(ctx, {
      action: 'suppression',
      entite: 'profil_import',
      entiteId: id,
      resume: `Suppression du profil d’import « ${profil.nom} »`,
      avant: profil,
    });
    await ecrireOutbox(ctx, 'profil_import', id, 'delete', profil.version);
  });
}

export async function obtenirProfil(id: string): Promise<ProfilImport | undefined> {
  return db.profilsImport.get(id);
}

/** Profils triés par nom (ordre alphabétique français). */
export async function listerProfils(): Promise<ProfilImport[]> {
  const profils = await db.profilsImport.toArray();
  return profils.sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}
