/**
 * Gestionnaire Web Locks simulé (`navigator.locks`) pour les tests, partagé entre plusieurs
 * « onglets » (copies de modules obtenues par `vi.resetModules()`) : verrous exclusifs, attente en
 * file d'arrivée, `ifAvailable`. `detenir` simule un autre onglet qui garde le verrou. Réservé aux tests.
 */

type Rappel = (verrou: { name: string; mode: 'exclusive' } | null) => unknown;

export interface VerrousSimules {
  /** Prend le verrou comme le ferait un autre onglet ; la fonction renvoyée le libère. */
  detenir(nom: string): Promise<() => void>;
  /** Noms des verrous détenus à cet instant. */
  detenus(): string[];
  /** Retire `navigator.locks`. */
  retirer(): void;
}

export function installerVerrousSimules(): VerrousSimules {
  const detenus = new Set<string>();
  const attentes = new Map<string, (() => void)[]>();

  const acquerir = async (nom: string): Promise<void> => {
    if (!detenus.has(nom)) {
      detenus.add(nom);
      return;
    }
    // Le verrou reste détenu : il est passé directement au suivant de la file.
    await new Promise<void>((r) => {
      const file = attentes.get(nom) ?? [];
      file.push(r);
      attentes.set(nom, file);
    });
  };
  const liberer = (nom: string): void => {
    const suivant = attentes.get(nom)?.shift();
    if (suivant) suivant();
    else detenus.delete(nom);
  };

  const request = async (nom: string, options: { ifAvailable?: boolean } | Rappel, rappel?: Rappel): Promise<unknown> => {
    const fonction = typeof options === 'function' ? options : rappel;
    const opts = typeof options === 'function' ? {} : options;
    if (!fonction) throw new TypeError('rappel manquant');
    if (opts.ifAvailable && detenus.has(nom)) return fonction(null);
    await acquerir(nom);
    try {
      return await fonction({ name: nom, mode: 'exclusive' });
    } finally {
      liberer(nom);
    }
  };

  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
  return {
    async detenir(nom) {
      await acquerir(nom);
      let libere = false;
      return () => {
        if (libere) return;
        libere = true;
        liberer(nom);
      };
    },
    detenus: () => [...detenus],
    retirer: () => {
      Reflect.deleteProperty(navigator, 'locks');
    },
  };
}
