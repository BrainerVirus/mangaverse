import { detectElectronCapabilities } from '@app/platform';
import { isRedirect } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Route } from '../routes/index.js';

function loadIndex(context: { platformDetectFn?: typeof detectElectronCapabilities } = {}) {
  return Route.options.beforeLoad?.({ context } as never);
}

function redirectOf(load: () => unknown): unknown {
  try {
    load();
  } catch (error) {
    return error;
  }
  return undefined;
}

afterEach(() => vi.unstubAllGlobals());

describe('landing entry route', () => {
  it('does not redirect the browser away from /', () => {
    expect(() => loadIndex()).not.toThrow();
  });

  it('keeps the Electron renderer boot at Discover rather than the landing', () => {
    const redirect = redirectOf(() => loadIndex({ platformDetectFn: detectElectronCapabilities }));
    expect(isRedirect(redirect)).toBe(true);
    expect(redirect).toMatchObject({ options: { to: '/discover' } });
  });

  it('keeps the Electron static renderer boot at Discover when the preload bridge is present', () => {
    vi.stubGlobal('mangaversePlatform', { getCapabilities: detectElectronCapabilities });
    const redirect = redirectOf(() => loadIndex());
    expect(isRedirect(redirect)).toBe(true);
    expect(redirect).toMatchObject({ options: { to: '/discover' } });
  });
});
