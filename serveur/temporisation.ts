// Temporisation serveur des essais (même logique que le PIN) : clés globales, le compte étant unique.
import { ESSAIS_AVANT_TEMPORISATION, dureeTemporisationMs } from '../src/securite/pin';
import type { Requeteur } from './base';
import { ErreurHttp } from './http';

export type CleTemporisation = 'connexion' | 'secours';

interface LigneTentatives extends Record<string, unknown> {
  echecs: number;
  bloque_jusqu: Date | string | null;
}

/** Lève 429 `temporise` si la clé est encore bloquée. */
export async function verifierTemporisation(tx: Requeteur, cle: CleTemporisation, maintenant: Date): Promise<void> {
  // Verrou tenu jusqu'à la fin de la transaction : les essais d'une même clé sont sérialisés,
  // des requêtes parallèles ne peuvent donc pas toutes passer avant l'écriture du blocage.
  await tx.requete('SELECT pg_advisory_xact_lock(hashtext($1))', [`tentatives:${cle}`]);
  const [ligne] = await tx.requete<LigneTentatives>('SELECT echecs, bloque_jusqu FROM tentatives WHERE cle = $1', [cle]);
  if (!ligne?.bloque_jusqu) return;
  const restantMs = new Date(ligne.bloque_jusqu).getTime() - maintenant.getTime();
  if (restantMs > 0) {
    throw new ErreurHttp(429, 'temporise', 'Trop d’essais. Réessayez plus tard.', restantMs);
  }
}

/** Compte un échec ; à partir du seuil, bloque pour la durée du palier. */
export async function noterEchec(tx: Requeteur, cle: CleTemporisation, maintenant: Date): Promise<void> {
  const [ligne] = await tx.requete<LigneTentatives>(
    `INSERT INTO tentatives (cle, echecs) VALUES ($1, 1)
     ON CONFLICT (cle) DO UPDATE SET echecs = tentatives.echecs + 1 RETURNING echecs, bloque_jusqu`,
    [cle],
  );
  const echecs = ligne?.echecs ?? ESSAIS_AVANT_TEMPORISATION;
  const duree = dureeTemporisationMs(echecs);
  if (duree > 0) {
    await tx.requete('UPDATE tentatives SET bloque_jusqu = $2 WHERE cle = $1', [cle, new Date(maintenant.getTime() + duree).toISOString()]);
  }
}

export async function effacerTentatives(tx: Requeteur, cle: CleTemporisation): Promise<void> {
  await tx.requete('DELETE FROM tentatives WHERE cle = $1', [cle]);
}
