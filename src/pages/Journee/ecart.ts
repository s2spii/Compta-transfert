/**
 * Évaluation d'un écart de rapprochement (constatée − calculée), partagée par les écrans
 * Journée et Balances.
 */

/** `aucun` : écart nul ; `tolere` : non nul mais dans la tolérance ; `alerte` : au-delà de la tolérance. */
export type NiveauEcart = 'aucun' | 'tolere' | 'alerte';

export interface EvaluationEcart {
  /** Constatée − calculée ; `null` si aucune balance constatée. */
  ecartCentimes: number | null;
  niveau: NiveauEcart | null;
}

export function evaluerEcart(constateeCentimes: number | null, calculeeCentimes: number, toleranceCentimes: number): EvaluationEcart {
  if (constateeCentimes === null) return { ecartCentimes: null, niveau: null };
  const ecartCentimes = constateeCentimes - calculeeCentimes;
  const niveau: NiveauEcart = ecartCentimes === 0 ? 'aucun' : Math.abs(ecartCentimes) > toleranceCentimes ? 'alerte' : 'tolere';
  return { ecartCentimes, niveau };
}
