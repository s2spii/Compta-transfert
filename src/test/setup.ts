/**
 * Initialisation commune des tests Vitest.
 * - `fake-indexeddb/auto` : IndexedDB en mémoire (Dexie fonctionne sans navigateur).
 * - `@testing-library/jest-dom/vitest` : matchers DOM (toBeInTheDocument, …).
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});
