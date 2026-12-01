/**
 * Repository des paramètres (enregistrement unique, clé `'parametres'`).
 */
import { fusionnerParametres } from '@/domaine/parametres';
import { schemaParametres } from '@/domaine/schemas';
import type { ActionAudit, Parametres } from '@/domaine/types';
import { contexteEcriture, ecrireAudit, ecrireOutbox, TABLES_TRACE, validerOuLever } from './commun';
import { db } from './db';

/** Paramètres modifiables (les champs techniques sont gérés par le repository). */
export type ModificationsParametres = Partial<Omit<Parametres, 'cle' | 'modifieLe' | 'version'>>;

export interface OptionsParametres {
  /** Action d'audit (défaut `parametres`) : `verrouillage`, `sauvegarde`… */
  action?: ActionAudit;
  /** Résumé d'audit personnalisé (fonction : calculé d'après les paramètres écrits). */
  resume?: string | ((apres: Parametres) => string);
}

/** Lit les paramètres (complétés par les valeurs par défaut D-06 si absents ou partiels). */
export async function lireParametres(): Promise<Parametres> {
  return fusionnerParametres(await db.parametres.get('parametres'));
}

/** Version des paramètres sans secret (le hachage du PIN n'est jamais écrit dans l'audit). */
export function parametresPourAudit(p: Parametres): unknown {
  return { ...p, verrouillage: { ...p.verrouillage, pin: p.verrouillage.pin ? '[défini]' : null } };
}

/**
 * Met à jour tout ou partie des paramètres (validation Zod, audit, outbox). `modifications` peut
 * être une fonction des paramètres ACTUELS, relus dans la même transaction (lecture + écriture
 * atomiques, revue #16 : compteur d'échecs du PIN, jamais de réécriture d'une valeur périmée).
 */
export async function mettreAJourParametres(
  modifications: ModificationsParametres | ((actuels: Parametres) => ModificationsParametres),
  options: OptionsParametres = {},
): Promise<Parametres> {
  return db.transaction('rw', TABLES_TRACE(), async () => {
    const ctx = await contexteEcriture();
    const avant = ctx.parametres;
    const modifs = typeof modifications === 'function' ? modifications(avant) : modifications;
    const apres = validerOuLever(schemaParametres, {
      ...avant,
      ...modifs,
      cle: 'parametres',
      modifieLe: ctx.maintenant,
      version: avant.version + 1,
    });
    await db.parametres.put(apres);
    const champs = Object.keys(modifs).join(', ');
    await ecrireAudit(
      { poste: apres.nomPoste, maintenant: ctx.maintenant },
      {
        action: options.action ?? 'parametres',
        entite: 'parametres',
        entiteId: 'parametres',
        resume:
          typeof options.resume === 'function' ? options.resume(apres) : (options.resume ?? `Modification des paramètres (${champs || 'aucun champ'})`),
        avant: parametresPourAudit(avant),
        apres: parametresPourAudit(apres),
      },
    );
    await ecrireOutbox(ctx, 'parametres', 'parametres', 'upsert', apres.version);
    return apres;
  });
}
