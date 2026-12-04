/**
 * Restauration d'une sauvegarde validée : REMPLACEMENT complet des données métier, en une seule
 * transaction (tout ou rien), précédé d'un instantané de sécurité des données actuelles.
 *
 * Conservés tels quels : les instantanés locaux (filet de sécurité), le verrouillage de
 * l'appareil (PIN) et le JOURNAL D'AUDIT LOCAL (append-only, revue #9) : les entrées de la
 * sauvegarde y sont fusionnées (dédoublonnage par identifiant, la version locale l'emporte en cas
 * de divergence, signalée). L'entrée `restauration_sauvegarde` trace l'empreinte SHA-256 du
 * fichier, sa date annoncée et les compteurs avant/après par table. Pour un instantané (pièces
 * jointes exclues), les pièces jointes actuelles sont conservées.
 */
import { formaterDateHeure } from '@/domaine/dates';
import { parametresParDefaut } from '@/domaine/parametres';
import { pluriel } from '@/domaine/texte';
import type { AuditEntree, Parametres } from '@/domaine/types';
import { journaliser } from '@/donnees/audit';
import { db, TABLES } from '@/donnees/db';
import { ErreurEtatInvalide, ErreurValidation } from '@/donnees/erreurs';
import { lireParametres } from '@/donnees/parametres';
import { marquerRestaurationAPropager, propagerApresRestauration, verifierPrealableRestauration } from '@/donnees/synchro/restauration';
import { sousVerrouSynchro } from '@/donnees/synchro/verrou';
import { resumeCompteurs } from './export';
import {
  empreinteSha256,
  TABLES_SAUVEGARDEES,
  type CompteursSauvegarde,
  type MetaSauvegarde,
  type SauvegardeValidee,
} from './format';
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
  /** Entrées d'audit de la sauvegarde ajoutées au journal local (absentes localement). */
  entreesAuditAjoutees: number;
  /** Entrées d'audit de la sauvegarde qui diffèrent de l'entrée locale de même identifiant (ignorées). */
  entreesAuditDivergentes: number;
}

function egalJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function plusRecent(...dates: (string | null | undefined)[]): string | null {
  return dates.filter((d): d is string => typeof d === 'string').sort().at(-1) ?? null;
}

/** Remplace toutes les données métier par celles de la sauvegarde (journal d'audit fusionné). */
export async function restaurerSauvegarde(s: SauvegardeValidee, options: OptionsRestauration = {}): Promise<ResultatRestauration> {
  const origine = options.origine ?? 'fichier';
  // Synchro active : cycle complet AVANT toute modification locale (refus sans rien toucher sinon).
  const synchroActive = await verifierPrealableRestauration();
  // Instantané et remplacement sous le verrou de synchronisation : jamais au milieu d'un cycle (de cet
  // onglet ou d'un autre) qui lirait des tables à moitié remplacées.
  const resultat = await sousVerrouSynchro(() => remplacerDonnees(s, origine, synchroActive, options));
  // Tous les appareils reviennent à cet état ; un échec réseau ici n'annule pas la restauration locale.
  if (synchroActive) await propagerApresRestauration();
  return resultat;
}

/** Instantané de sécurité puis remplacement en une transaction ; à n'appeler que sous le verrou de synchronisation. */
async function remplacerDonnees(
  s: SauvegardeValidee,
  origine: NonNullable<OptionsRestauration['origine']>,
  synchroActive: boolean,
  options: OptionsRestauration,
): Promise<ResultatRestauration> {
  const securite = options.instantaneAvant === false ? null : await creerInstantane('avant-restauration');
  const conserverPieces = s.meta.piecesJointes === 'exclues';
  // L'audit n'est jamais vidé : il est fusionné (append-only).
  const aRemplacer = TABLES_SAUVEGARDEES.filter((t) => t !== 'parametres' && t !== 'audit' && !(conserverPieces && t === 'piecesJointes'));

  return db.transaction('rw', TABLES.map((t) => db.table(t)), async () => {
    const compteursAvant = await compterDonneesActuelles();
    const actuels = await lireParametres();
    await Promise.all([...aRemplacer, 'parametres' as const].map((t) => db.table(t).clear()));
    for (const t of aRemplacer) {
      const enregistrements = s.tables[t];
      if (enregistrements.length > 0) await db.table(t).bulkAdd(enregistrements);
    }

    // Fusion du journal d'audit : l'entrée locale l'emporte toujours (jamais modifiée ni supprimée).
    const locales = new Map<string, AuditEntree>();
    const existantes = await db.audit.bulkGet(s.tables.audit.map((e) => e.id));
    existantes.forEach((e) => {
      if (e) locales.set(e.id, e);
    });
    const ajoutees: AuditEntree[] = [];
    let divergentes = 0;
    for (const entree of s.tables.audit) {
      const locale = locales.get(entree.id);
      if (!locale) ajoutees.push(entree);
      else if (!egalJson(locale, entree)) divergentes += 1;
    }
    if (ajoutees.length > 0) await db.audit.bulkAdd(ajoutees);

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
    if (synchroActive) await marquerRestaurationAPropager();
    const compteursApres = await compterDonneesActuelles();
    const empreinte = s.empreinteFichier ?? null;
    const piecesRetypees = s.piecesRetypees ?? [];
    const morceaux = [
      `Restauration ${origine === 'fichier' ? 'de la sauvegarde' : 'de l’instantané'} du ${formaterDateHeure(s.meta.creeLe)} (poste « ${s.meta.poste} ») : ${resumeCompteurs(s.meta.compteurs)}`,
      empreinte ? `empreinte SHA-256 ${empreinte.slice(0, 12)}…` : null,
      `journal d’audit local conservé, ${pluriel(ajoutees.length, 'entrée ajoutée', 'entrées ajoutées')} depuis la sauvegarde`,
      piecesRetypees.length > 0
        ? `${pluriel(piecesRetypees.length, 'justificatif')} d’un format non pris en charge (${[...new Set(piecesRetypees.map((p) => p.typeMimeOrigine || 'type inconnu'))].join(', ')}) restauré${piecesRetypees.length > 1 ? 's' : ''} en téléchargement seulement`
        : null,
      divergentes > 0
        ? `ATTENTION : ${divergentes === 1 ? '1 entrée du journal de la sauvegarde diffère' : `${divergentes} entrées du journal de la sauvegarde diffèrent`} de l’entrée locale (version locale conservée)`
        : null,
    ];
    await journaliser({
      action: 'restauration_sauvegarde',
      entite: 'systeme',
      resume: morceaux.filter((m) => m !== null).join(' ; '),
      apres: {
        meta: s.meta,
        empreinteFichier: empreinte,
        dateAnnoncee: s.meta.creeLe,
        compteursAvant,
        compteursApres,
        entreesAuditAjoutees: ajoutees.length,
        entreesAuditDivergentes: divergentes,
        instantaneSecurite: securite?.id ?? null,
        piecesRetypees,
      },
    });
    return {
      compteurs: s.meta.compteurs,
      instantaneSecurite: securite?.id ?? null,
      entreesAuditAjoutees: ajoutees.length,
      entreesAuditDivergentes: divergentes,
    };
  });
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
  return { ...(await validerSauvegarde(brut)), empreinteFichier: await empreinteSha256(new TextEncoder().encode(instantane.contenu)) };
}

/** Restaure un instantané local (pièces jointes actuelles conservées). */
export async function restaurerInstantane(id: string): Promise<ResultatRestauration> {
  return restaurerSauvegarde(await lireInstantane(id), { origine: 'instantane' });
}
