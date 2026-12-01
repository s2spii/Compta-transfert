/**
 * Verrouillage par code PIN : activation, changement, désactivation et tentatives de
 * déverrouillage, avec compteur d'échecs et temporisation progressive PERSISTÉS dans
 * `Parametres.verrouillage` (ils survivent au rechargement de la page).
 *
 * Revue K (défaut n° 6) : chaque essai est RÉSERVÉ avant la vérification (PBKDF2, asynchrone,
 * hors transaction) : une transaction vérifie la temporisation ET compte l'essai comme un échec
 * (compteur relu et incrémenté, temporisation posée dès le seuil atteint). Des essais lancés en
 * même temps (plusieurs onglets) se succèdent donc dans cette transaction : au-delà du seuil, ils
 * sont temporisés sans être vérifiés ; un essai interrompu (onglet fermé pendant la vérification)
 * reste compté. Un succès remet le compteur à zéro dans une transaction qui relit les paramètres
 * et ne réécrit jamais le champ `pin` (revue #16) ; si le code a été changé pendant la
 * vérification, l'ancien code ne déverrouille pas.
 *
 * Toute écriture passe par `mettreAJourParametres` (action d'audit `verrouillage`) ; le journal
 * ne contient jamais le PIN ni son hachage (`parametresPourAudit` le masque).
 */
import type { Parametres, ParametresVerrouillage, PinVerrouillage } from '@/domaine/types';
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

/**
 * Écrit l'état de verrouillage calculé à partir de l'état ACTUEL (relu dans la transaction).
 */
async function enregistrerVerrouillage(
  modifier: (actuel: ParametresVerrouillage) => ParametresVerrouillage,
  resume: string | ((apres: ParametresVerrouillage) => string),
): Promise<Parametres> {
  return mettreAJourParametres((p) => ({ verrouillage: modifier(p.verrouillage) }), {
    action: 'verrouillage',
    resume: typeof resume === 'function' ? (apres) => resume(apres.verrouillage) : resume,
  });
}

/** Abandon de la transaction de réservation (rien n'est écrit) : temporisation en cours ou aucun PIN. */
class EssaiNonReserve extends Error {
  readonly resultat: ResultatDeverrouillage;

  constructor(resultat: ResultatDeverrouillage) {
    super('Essai non réservé');
    this.name = 'EssaiNonReserve';
    this.resultat = resultat;
  }
}

interface EssaiReserve {
  /** Hachage contre lequel l'essai est vérifié (lu dans la transaction de réservation). */
  pin: PinVerrouillage;
  /** Nombre d'échecs comptés, cet essai compris. */
  tentatives: number;
  bloqueJusquA: string | null;
}

function memePin(a: PinVerrouillage | null, b: PinVerrouillage): boolean {
  return a !== null && a.hachage === b.hachage && a.sel === b.sel && a.iterations === b.iterations;
}

/**
 * Réserve un essai (revue K, défaut n° 6) : dans UNE transaction, refuse l'essai si une
 * temporisation est en cours, sinon le compte comme un échec et pose la temporisation si le seuil
 * est atteint. Renvoie le résultat final si l'essai n'a pas lieu (temporisé, aucun PIN).
 */
async function reserverEssai(maintenant: Date, contexte: string): Promise<EssaiReserve | ResultatDeverrouillage> {
  // Rempli par la fonction de modification, exécutée DANS la transaction d'écriture.
  const reservation: { essai: EssaiReserve | null } = { essai: null };
  try {
    await enregistrerVerrouillage(
      (actuel) => {
        if (!actuel.pin) throw new EssaiNonReserve({ ok: true });
        if (etatTemporisation(actuel, maintenant).bloque && actuel.bloqueJusquA) {
          throw new EssaiNonReserve({ ok: false, motif: 'temporise', bloqueJusquA: actuel.bloqueJusquA });
        }
        const tentatives = actuel.tentativesEchouees + 1;
        const duree = dureeTemporisationMs(tentatives);
        const bloqueJusquA = duree > 0 ? new Date(maintenant.getTime() + duree).toISOString() : null;
        reservation.essai = { pin: actuel.pin, tentatives, bloqueJusquA };
        return { ...actuel, tentativesEchouees: tentatives, bloqueJusquA };
      },
      (etat) => `${contexte} : code soumis, essai n° ${etat.tentativesEchouees} (compté comme un échec jusqu’à sa vérification)`,
    );
  } catch (e) {
    if (e instanceof EssaiNonReserve) return e.resultat;
    throw e;
  }
  if (!reservation.essai) throw new Error('Réservation de l’essai introuvable après écriture.');
  return reservation.essai;
}

/**
 * Vérifie un PIN en appliquant la temporisation et en comptant les échecs (cœur commun au
 * déverrouillage et aux changements de code : pas de contournement possible par les Paramètres).
 */
async function verifierAvecLimitation(pin: string, maintenant: Date, contexte: string): Promise<ResultatDeverrouillage> {
  const { verrouillage } = await lireParametres();
  if (!verrouillage.pin) return { ok: true };
  // Refus immédiat, sans écriture, si une temporisation est déjà en cours.
  if (etatTemporisation(verrouillage, maintenant).bloque && verrouillage.bloqueJusquA) {
    return { ok: false, motif: 'temporise', bloqueJusquA: verrouillage.bloqueJusquA };
  }

  const essai = await reserverEssai(maintenant, contexte);
  if ('ok' in essai) return essai;

  if (await verifierPin(pin, essai.pin)) {
    try {
      await enregistrerVerrouillage(
        (actuel) => {
          // Code changé (ou retiré) pendant la vérification : l'ancien code ne déverrouille plus.
          if (actuel.pin !== null && !memePin(actuel.pin, essai.pin)) {
            throw new EssaiNonReserve({
              ok: false,
              motif: 'incorrect',
              essaisRestants: Math.max(0, ESSAIS_AVANT_TEMPORISATION - actuel.tentativesEchouees),
              bloqueJusquA: actuel.bloqueJusquA,
            });
          }
          // Seuls le compteur et la temporisation changent : `pin` est celui relu ici.
          return { ...actuel, tentativesEchouees: 0, bloqueJusquA: null };
        },
        `${contexte} réussi`,
      );
    } catch (e) {
      if (e instanceof EssaiNonReserve) {
        await journaliser({ action: 'verrouillage', entite: 'systeme', resume: `${contexte} refusé : le code a été changé pendant la vérification` });
        return e.resultat;
      }
      throw e;
    }
    return { ok: true };
  }

  // L'échec est déjà compté (réservation) : il reste à le tracer.
  const duree = dureeTemporisationMs(essai.tentatives);
  await journaliser({
    action: 'verrouillage',
    entite: 'systeme',
    resume: `${contexte} refusé : code incorrect (échec n° ${essai.tentatives})${duree > 0 ? `, nouvel essai possible dans ${formaterDuree(duree)}` : ''}`,
  });
  return {
    ok: false,
    motif: 'incorrect',
    essaisRestants: Math.max(0, ESSAIS_AVANT_TEMPORISATION - essai.tentatives),
    bloqueJusquA: essai.bloqueJusquA,
  };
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
  return enregistrerVerrouillage(
    (actuel) => ({ ...actuel, actif: true, pin, tentativesEchouees: 0, bloqueJusquA: null }),
    changement ? 'Code PIN modifié' : 'Code PIN défini : verrouillage activé',
  );
}

/** Désactive le verrouillage et efface le hachage du PIN (ancien PIN obligatoire). */
export async function desactiverPin(ancienPin: string): Promise<Parametres> {
  await exigerAncienPin(ancienPin, 'Désactivation du verrouillage');
  return enregistrerVerrouillage(
    (actuel) => ({ ...actuel, actif: false, pin: null, tentativesEchouees: 0, bloqueJusquA: null }),
    'Verrouillage désactivé : code PIN effacé',
  );
}

/** Délai d'inactivité avant verrouillage automatique (1 à 240 minutes). */
export async function modifierDelaiInactivite(minutes: number): Promise<Parametres> {
  return enregistrerVerrouillage(
    (actuel) => ({ ...actuel, delaiInactiviteMinutes: minutes }),
    `Délai de verrouillage automatique : ${minutes} minute${minutes > 1 ? 's' : ''}`,
  );
}
