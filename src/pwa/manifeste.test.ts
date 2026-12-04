/** Manifeste : la description reste vraie avec ou sans synchronisation. */
import { describe, expect, it } from 'vitest';
import { configurationPwa } from '../../pwa.config';

describe('manifeste de la PWA', () => {
  it('description neutre : hors ligne d’abord, synchronisation chiffrée facultative', () => {
    const description = configurationPwa.manifest ? configurationPwa.manifest.description : undefined;
    expect(description).toContain('Hors ligne d’abord, synchronisation chiffrée facultative.');
    expect(description).not.toMatch(/restent sur l.appareil|ne quitte/);
  });
});
