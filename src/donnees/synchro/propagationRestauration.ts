/** Propagation au serveur d'une restauration locale en attente (voir `restauration.ts`). */
import { TABLES_SYNCHRO } from '@/domaine/synchro';
import { db } from '../db';
import type { ClientApi } from './client';
import { lireEtatSynchro, modifierEtatSynchro } from './etat';
import { remplirOutboxAudit, remplirOutboxComplete } from './serialisation';

/**
 * Propage au serveur une restauration locale en attente : nouvelle génération, révisions vidées,
 * envoi complet (données et audit) puis drapeau baissé. Sans effet si rien n'est en attente.
 * Appelée par le moteur au début d'un cycle ; une erreur laisse le drapeau levé (rejouable : le
 * serveur reconnaît l'identifiant de restauration et répond sans rien refaire).
 *
 * Toutes les écritures locales suivant la réponse du serveur forment UNE transaction : le drapeau
 * ne tombe que si l'outbox est remplie.
 */
export async function propagerRestaurationEnAttente(client: ClientApi): Promise<void> {
  const etat = await lireEtatSynchro();
  if (!etat.restaurationAPropager) return;
  const { generation } = await client.restaurationCompte(etat.generation, etat.restaurationId ?? crypto.randomUUID());
  const tables = new Set([db.revisionsSynchro, db.synchro, db.outbox, db.audit, ...TABLES_SYNCHRO.map((t) => db.table(t))]);
  await db.transaction('rw', [...tables], async () => {
    await db.revisionsSynchro.clear();
    await modifierEtatSynchro({ generation, curseur: 0 });
    await remplirOutboxComplete();
    // Les entrées d'audit fusionnées par la restauration n'ont pas d'entrée d'outbox propre.
    await remplirOutboxAudit();
    await modifierEtatSynchro({ restaurationAPropager: false, restaurationId: null });
  });
}
