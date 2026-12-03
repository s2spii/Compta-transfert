/** Propagation au serveur d'une restauration locale en attente (voir `restauration.ts`). */
import { db } from '../db';
import type { ClientApi } from './client';
import { lireEtatSynchro, modifierEtatSynchro } from './etat';
import { remplirOutboxAudit, remplirOutboxComplete } from './serialisation';

/**
 * Propage au serveur une restauration locale en attente : nouvelle génération, révisions vidées,
 * envoi complet (données et audit) puis drapeau baissé. Sans effet si rien n'est en attente.
 * Appelée par le moteur au début d'un cycle ; une erreur laisse le drapeau levé (rejouable).
 */
export async function propagerRestaurationEnAttente(client: ClientApi): Promise<void> {
  const etat = await lireEtatSynchro();
  if (!etat.restaurationAPropager) return;
  const { generation } = await client.restaurationCompte(etat.generation);
  await db.transaction('rw', db.revisionsSynchro, db.synchro, async () => {
    await db.revisionsSynchro.clear();
    await modifierEtatSynchro({ generation, curseur: 0, restaurationAPropager: false });
  });
  await remplirOutboxComplete();
  // Les entrées d'audit fusionnées par la restauration n'ont pas d'entrée d'outbox propre.
  await remplirOutboxAudit();
}

