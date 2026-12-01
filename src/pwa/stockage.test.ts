import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { demanderStockagePersistant, demanderStockagePersistantAuPremierLancement, formaterOctets, lireEtatStockage } from './stockage';

const original = Object.getOwnPropertyDescriptor(navigator, 'storage');

function simulerStorage(api: Partial<StorageManager> | undefined) {
  Object.defineProperty(navigator, 'storage', { value: api, configurable: true });
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  if (original) Object.defineProperty(navigator, 'storage', original);
  else Reflect.deleteProperty(navigator, 'storage');
});

describe('formaterOctets', () => {
  it('formate en unités françaises', () => {
    expect(formaterOctets(0).replace(/\s/g, ' ')).toBe('0 o');
    expect(formaterOctets(1536).replace(/\s/g, ' ')).toBe('1,5 Ko');
    expect(formaterOctets(12_900_000).replace(/\s/g, ' ')).toBe('12,3 Mo');
    expect(formaterOctets(3 * 1024 ** 3).replace(/\s/g, ' ')).toBe('3 Go');
  });
});

describe('état du stockage', () => {
  it('lit la persistance et l’estimation', async () => {
    simulerStorage({ persisted: () => Promise.resolve(true), estimate: () => Promise.resolve({ usage: 2048, quota: 10_000 }) });
    expect(await lireEtatStockage()).toEqual({ prisEnCharge: true, persistant: true, utiliseOctets: 2048, quotaOctets: 10_000 });
  });

  it('gère un navigateur sans API de stockage', async () => {
    simulerStorage(undefined);
    expect(await lireEtatStockage()).toEqual({ prisEnCharge: false, persistant: null, utiliseOctets: null, quotaOctets: null });
    expect(await demanderStockagePersistant()).toBeNull();
  });
});

describe('demande de stockage persistant', () => {
  it('n’est faite automatiquement qu’au premier lancement', async () => {
    const persist = vi.fn(() => Promise.resolve(true));
    simulerStorage({ persist, persisted: () => Promise.resolve(false) });
    await demanderStockagePersistantAuPremierLancement();
    await demanderStockagePersistantAuPremierLancement();
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('ne redemande pas si le stockage est déjà persistant', async () => {
    const persist = vi.fn(() => Promise.resolve(true));
    simulerStorage({ persist, persisted: () => Promise.resolve(true) });
    await demanderStockagePersistantAuPremierLancement();
    expect(persist).not.toHaveBeenCalled();
  });
});
