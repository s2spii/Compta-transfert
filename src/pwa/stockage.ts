/**
 * Stockage persistant (D-11) : `navigator.storage.persist()` est demandé au premier lancement
 * pour que le navigateur n'efface pas les données en cas de manque de place, et l'espace utilisé
 * est estimé pour l'écran Paramètres.
 */

const CLE_DEMANDE = 'compta-transfert:stockage-persistant-demande';

export interface EtatStockage {
  /** Le navigateur expose l'API StorageManager. */
  prisEnCharge: boolean;
  /** `true` si le stockage est persistant ; `null` si inconnu. */
  persistant: boolean | null;
  utiliseOctets: number | null;
  quotaOctets: number | null;
}

function gestionnaire(): StorageManager | undefined {
  return typeof navigator !== 'undefined' && 'storage' in navigator ? navigator.storage : undefined;
}

export async function lireEtatStockage(): Promise<EtatStockage> {
  const storage = gestionnaire();
  if (!storage) return { prisEnCharge: false, persistant: null, utiliseOctets: null, quotaOctets: null };
  const [persistant, estimation] = await Promise.all([
    typeof storage.persisted === 'function' ? storage.persisted().catch(() => null) : Promise.resolve(null),
    typeof storage.estimate === 'function' ? storage.estimate().catch(() => null) : Promise.resolve(null),
  ]);
  return {
    prisEnCharge: true,
    persistant,
    utiliseOctets: estimation?.usage ?? null,
    quotaOctets: estimation?.quota ?? null,
  };
}

/** Demande le stockage persistant. `null` si l'API n'existe pas. */
export async function demanderStockagePersistant(): Promise<boolean | null> {
  const storage = gestionnaire();
  if (!storage || typeof storage.persist !== 'function') return null;
  try {
    return await storage.persist();
  } catch {
    return false;
  }
}

/** Demande automatique, une seule fois par appareil (au premier lancement). */
export async function demanderStockagePersistantAuPremierLancement(): Promise<void> {
  try {
    if (localStorage.getItem(CLE_DEMANDE)) return;
    localStorage.setItem(CLE_DEMANDE, new Date().toISOString());
  } catch {
    // Stockage local indisponible : on tente quand même la demande.
  }
  const storage = gestionnaire();
  if (!storage) return;
  if (typeof storage.persisted === 'function' && (await storage.persisted().catch(() => false))) return;
  await demanderStockagePersistant();
}

const UNITES = ['o', 'Ko', 'Mo', 'Go', 'To'] as const;

/** « 12,3 Mo » (base 1024, au plus une décimale). */
export function formaterOctets(octets: number): string {
  let valeur = Math.max(0, octets);
  let unite = 0;
  while (valeur >= 1024 && unite < UNITES.length - 1) {
    valeur /= 1024;
    unite += 1;
  }
  const nombre = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: unite === 0 ? 0 : 1 }).format(valeur);
  return `${nombre}\u00a0${UNITES[unite]}`;
}
