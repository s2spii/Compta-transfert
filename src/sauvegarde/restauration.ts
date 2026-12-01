/**
 * Restauration d'une sauvegarde validée : REMPLACEMENT complet des données, en une seule
 * transaction (tout ou rien), précédé d'un instantané de sécurité des données actuelles.
 *
 * Conservés tels quels : les instantanés locaux (filet de sécurité) et le verrouillage de
 * l'appareil (PIN). Pour un instantané (pièces jointes exclues), les pièces jointes actuelles
 * sont conservées.
 */
import { formaterDateHeure } from '@/domaine/dates';
import { parametresParDefaut } from '@/domaine/parametres';
import type { Parametres } from '@/domaine/types';
import { journaliser } from '@/donnees/audit';
import { db, TABLES } from '@/donnees/db';
import { ErreurEtatInvalide, ErreurValidation } from '@/donnees/erreurs';
import { lireParametres } from '@/donnees/parametres';
import { resumeCompteurs } from './export';
import { TABLES_SAUVEGARDEES, type CompteursSauvegarde, type MetaSauvegarde, type SauvegardeValidee } from './format';
import { creerInstantane } from './instantanes';
import { validerSauvegarde } from './lecture';

export interface ApercuSauvegarde {
  creeLe: string;
  poste: string;
  versionApp: string;
  piecesJointes: MetaSauvegarde['piecesJointes'];
  compteurs: CompteursSauvegarde;
}

export function apercuSauvegarde(s: SauvegardeValidee): ApercuSauvegarde {
  const { creeLe, poste, versionApp, piecesJointes, compteurs } = s.meta;
  return { creeLe, poste, versionApp, piecesJointes, compteurs };
}

/** Nombre d'enregistrements actuellement en base, par table (comparaison dans l'aperçu). */
export async function compterDonneesActuelles(): Promise<CompteursSauvegarde> {
  const comptes = await Promise.all(TABLES_SAUVEGARDEES.map((t) => db.table(t).count()));
  const resultat = {} as CompteursSauvegarde;
  TABLES_SAUVEGARDEES.forEach((t, i) => {
    resultat[t] = comptes[i] ?? 0;
  });
  return resultat;
}

export interface OptionsRestauration {
  /** Instantané des données actuelles avant remplacement (défaut : oui). */
  instantaneAvant?: boolean;
  /** `fichier` (sauvegarde externe) ou `instantane` (copie locale). */
  origine?: 'fichier' | 'instantane';
}

export interface ResultatRestauration {
  compteurs: CompteursSauvegarde;
  /** Identifiant de l'instantané de sécurité créé avant remplacement (`null` si base vide). */
  instantaneSecurite: string | null;
}

function plusRecent(...dates: (string | null | undefined)[]): string | null {
  return dates.filter((d): d is string => typeof d === 'string').sort().at(-1) ?? null;
}

/** Remplace toutes les données par celles de la sauvegarde. */
export async function restaurerSauvegarde(s: SauvegardeValidee, options: OptionsRestauration = {}): Promise<ResultatRestauration> {
  const origine = options.origine ?? 'fichier';
  const securite = options.instantaneAvant === false ? null : await creerInstantane('avant-restauration');
  const conserverPieces = s.meta.piecesJointes === 'exclues';
  const aRemplacer = TABLES_SAUVEGARDEES.filter((t) => t !== 'parametres' && !(conserverPieces && t === 'piecesJointes'));

  await db.transaction('rw', TABLES.map((t) => db.table(t)), async () => {
    const actuels = await lireParametres();
    await Promise.all([...aRemplacer, 'parametres' as const].map((t) => db.table(t).clear()));
    for (const t of aRemplacer) {
      const enregistrements = s.tables[t];
      if (enregistrements.length > 0) await db.table(t).bulkAdd(enregistrements);
    }
    const restaures = s.tables.parametres[0] ?? parametresParDefaut();
    const parametres: Parametres = {
      ...restaures,
      // Le PIN et l'état de verrouillage restent ceux de CET appareil.
      verrouillage: actuels.verrouillage,
      derniereSauvegardeLe: plusRecent(actuels.derniereSauvegardeLe, restaures.derniereSauvegardeLe, origine === 'fichier' ? s.meta.creeLe : null),
      modifieLe: new Date().toISOString(),
      version: Math.max(actuels.version, restaures.version) + 1,
    };
    await db.parametres.put(parametres);
    await journaliser({
      action: 'restauration_sauvegarde',
      entite: 'systeme',
      resume: `Restauration ${origine === 'fichier' ? 'de la sauvegarde' : 'de l’instantané'} du ${formaterDateHeure(s.meta.creeLe)} (poste « ${s.meta.poste} ») : ${resumeCompteurs(s.meta.compteurs)}`,
      apres: { meta: s.meta, instantaneSecurite: securite?.id ?? null },
    });
  });
  return { compteurs: s.meta.compteurs, instantaneSecurite: securite?.id ?? null };
}

/** Lit et valide un instantané local (sans rien modifier). */
export async function lireInstantane(id: string): Promise<SauvegardeValidee> {
  const instantane = await db.instantanes.get(id);
  if (!instantane) throw new ErreurEtatInvalide('Cet instantané n’existe plus (il a peut-être été remplacé par un plus récent).');
  let brut: unknown;
  try {
    brut = JSON.parse(instantane.contenu);
  } catch {
    throw new ErreurValidation('Instantané illisible.');
  }
  return validerSauvegarde(brut);
}

/** Restaure un instantané local (pièces jointes actuelles conservées). */
export async function restaurerInstantane(id: string): Promise<ResultatRestauration> {
  return restaurerSauvegarde(await lireInstantane(id), { origine: 'instantane' });
}
