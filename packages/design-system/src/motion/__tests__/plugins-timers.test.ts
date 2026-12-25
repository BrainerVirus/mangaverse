import { afterEach, expect, it, vi } from 'vitest';
import { registerGsapPlugins } from '../plugins.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('Given the real GSAP plugins, When they are registered, Then no timer is left polling the page', () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
  const polling = vi.spyOn(globalThis, 'setInterval');
  registerGsapPlugins();
  // It would outlive every component, and a test file's page too (#874).
  expect(polling).not.toHaveBeenCalled();
});
