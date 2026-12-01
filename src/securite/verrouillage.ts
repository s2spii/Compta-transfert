/**
 * Verrouillage par code PIN : activation, changement, désactivation et tentatives de
 * déverrouillage, avec compteur d'échecs et temporisation progressive PERSISTÉS dans
 * `Parametres.verrouillage` (ils survivent au rechargement de la page).
 *
 * Toute écriture passe par `mettreAJourParametres` (action d'audit `verrouillage`) ; le journal
 * ne contient jamais le PIN ni son hachage (`parametresPourAudit` le masque).
 */
import type { Parametres, ParametresVerrouillage } from '@/domaine/types';
import { journaliser } from '@/donnees/audit';
import { ErreurMetier, ErreurValidation } from '@/donnees/erreurs';
import { lireParametres, mettreAJourParametres } from '@/donnees/parametres';
import { dureeTemporisationMs, ESSAIS_AVANT_TEMPORISATION, etatTemporisation, hacherPin, messageFormatPin, verifierPin } from './pin';

/** Code PIN erroné (message prêt à afficher, compatible avec `messageErreur`). */
export class ErreurPinIncorrect extends ErreurMetier {
  readonly bloqueJusquA: string | null;

  constructor(message: string, bloqueJusquA: string | null = null) {
    super('validation', message);
    this.name = 'ErreurPinIncorrect';
    this.bloqueJusquA = bloqueJusquA;
  }
}

export type ResultatDeverrouillage =
  | { ok: true }
  | { ok: false; motif: 'incorrect'; essaisRestants: number; bloqueJusquA: string | null }
  | { ok: false; motif: 'temporise'; bloqueJusquA: string };

/** Vrai si un PIN est défini et le verrouillage activé. */
export function verrouillageDisponible(p: Pick<Parametres, 'verrouillage'>): boolean {
  return p.verrouillage.actif && p.verrouillage.pin !== null;
}

/** Durée lisible : « 30 secondes », « 2 minutes ». */
export function formaterDuree(ms: number): string {
  const secondes = Math.max(1, Math.ceil(ms / 1000));
  if (secondes < 60) return `${secondes} seconde${secondes > 1 ? 's' : ''}`;
  const minutes = Math.ceil(secondes / 60);
  return `${minutes} minute${minutes > 1 ? 's' : ''}`;
}

async function enregistrerVerrouillage(verrouillage: ParametresVerrouillage, resume: string): Promise<Parametres> {
  return mettreAJourParametres({ verrouillage }, { action: 'verrouillage', resume });
}

/**
 * Vérifie un PIN en appliquant la temporisation et en comptant les échecs (cœur commun au
 * déverrouillage et aux changements de code : pas de contournement possible par les Paramètres).
 */
async function verifierAvecLimitation(pin: string, maintenant: Date, contexte: string): Promise<ResultatDeverrouillage> {
  const { verrouillage } = await lireParametres();
  if (!verrouillage.pin) return { ok: true };

  const temporisation = etatTemporisation(verrouillage, maintenant);
  if (temporisation.bloque && verrouillage.bloqueJusquA) {
    return { ok: false, motif: 'temporise', bloqueJusquA: verrouillage.bloqueJusquA };
  }

  if (await verifierPin(pin, verrouillage.pin)) {
    if (verrouillage.tentativesEchouees > 0 || verrouillage.bloqueJusquA !== null) {
      await enregistrerVerrouillage({ ...verrouillage, tentativesEchouees: 0, bloqueJusquA: null }, `${contexte} réussi`);
    } else {
      await journaliser({ action: 'verrouillage', entite: 'systeme', resume: `${contexte} réussi` });
    }
    return { ok: true };
  }

  const tentatives = verrouillage.tentativesEchouees + 1;
  const duree = dureeTemporisationMs(tentatives);
  const bloqueJusquA = duree > 0 ? new Date(maintenant.getTime() + duree).toISOString() : null;
  await enregistrerVerrouillage(
    { ...verrouillage, tentativesEchouees: tentatives, bloqueJusquA },
    `${contexte} refusé : code incorrect (échec n° ${tentatives})${duree > 0 ? `, nouvel essai possible dans ${formaterDuree(duree)}` : ''}`,
  );
  return { ok: false, motif: 'incorrect', essaisRestants: Math.max(0, ESSAIS_AVANT_TEMPORISATION - tentatives), bloqueJusquA };
}

/** Message utilisateur d'un échec de vérification. */
export function messageEchec(resultat: Exclude<ResultatDeverrouillage, { ok: true }>, maintenant: Date = new Date()): string {
  if (resultat.bloqueJusquA) {
    const attente = formaterDuree(Date.parse(resultat.bloqueJusquA) - maintenant.getTime());
    return resultat.motif === 'temporise'
      ? `Trop d’essais. Réessayez dans ${attente}.`
      : `Code incorrect. Trop d’essais : réessayez dans ${attente}.`;
  }
  return resultat.motif === 'incorrect'
    ? `Code incorrect. ${resultat.essaisRestants} essai${resultat.essaisRestants > 1 ? 's' : ''} avant temporisation.`
    : 'Code incorrect.';
}

/** Tente de déverrouiller l'application. Trace chaque réussite et chaque échec dans l'audit. */
export async function tenterDeverrouillage(pin: string, maintenant: Date = new Date()): Promise<ResultatDeverrouillage> {
  return verifierAvecLimitation(pin, maintenant, 'Déverrouillage');
}

async function exigerAncienPin(ancienPin: string | undefined, contexte: string): Promise<void> {
  const maintenant = new Date();
  const resultat = await verifierAvecLimitation(ancienPin ?? '', maintenant, contexte);
  if (!resultat.ok) throw new ErreurPinIncorrect(messageEchec(resultat, maintenant).replace(/^Code/, 'Code actuel'), resultat.bloqueJusquA);
}

/**
 * Définit (ou change) le code PIN et active le verrouillage. Si un PIN existe déjà, `ancienPin`
 * est obligatoire et vérifié (échecs comptés).
 */
export async function activerPin(nouveauPin: string, ancienPin?: string): Promise<Parametres> {
  const probleme = messageFormatPin(nouveauPin);
  if (probleme) throw new ErreurValidation([{ chemin: 'pin', message: probleme }]);
  const avant = await lireParametres();
  const changement = avant.verrouillage.pin !== null;
  if (changement) await exigerAncienPin(ancienPin, 'Changement de code');
  const pin = await hacherPin(nouveauPin);
  const { verrouillage } = await lireParametres();
  return enregistrerVerrouillage(
    { ...verrouillage, actif: true, pin, tentativesEchouees: 0, bloqueJusquA: null },
    changement ? 'Code PIN modifié' : 'Code PIN défini : verrouillage activé',
  );
}

/** Désactive le verrouillage et efface le hachage du PIN (ancien PIN obligatoire). */
export async function desactiverPin(ancienPin: string): Promise<Parametres> {
  await exigerAncienPin(ancienPin, 'Désactivation du verrouillage');
  const { verrouillage } = await lireParametres();
  return enregistrerVerrouillage(
    { ...verrouillage, actif: false, pin: null, tentativesEchouees: 0, bloqueJusquA: null },
    'Verrouillage désactivé : code PIN effacé',
  );
}

/** Délai d'inactivité avant verrouillage automatique (1 à 240 minutes). */
export async function modifierDelaiInactivite(minutes: number): Promise<Parametres> {
  const { verrouillage } = await lireParametres();
  return enregistrerVerrouillage(
    { ...verrouillage, delaiInactiviteMinutes: minutes },
    `Délai de verrouillage automatique : ${minutes} minute${minutes > 1 ? 's' : ''}`,
  );
}
