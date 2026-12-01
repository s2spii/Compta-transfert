/**
 * Préférences locales de l'écran d'import (propres à ce navigateur) : règles de vérification
 * activées ou désactivées. Lecture et écriture protégées (navigation privée, stockage bloqué).
 */
import { CODES_REGLES, type ActivationRegles } from '@/import-csv/validation/regles';

const CLE = 'compta-transfert:import:regles';

export function lireActivationRegles(): ActivationRegles {
  try {
    const brut: unknown = JSON.parse(localStorage.getItem(CLE) ?? '{}');
    if (typeof brut !== 'object' || brut === null) return {};
    const activation: ActivationRegles = {};
    for (const code of CODES_REGLES) {
      const valeur = (brut as Record<string, unknown>)[code];
      if (typeof valeur === 'boolean') activation[code] = valeur;
    }
    return activation;
  } catch {
    return {};
  }
}

export function ecrireActivationRegles(activation: ActivationRegles): void {
  try {
    localStorage.setItem(CLE, JSON.stringify(activation));
  } catch {
    // Stockage indisponible : la préférence ne vaut que pour cette session.
  }
}
