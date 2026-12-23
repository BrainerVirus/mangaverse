import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('app channel and version', () => {
  it('takes both from the build on web', async () => {
    vi.stubGlobal('__MANGAVERSE_APP_VERSION__', '0.2.2-nightly.20261222.41');
    vi.stubGlobal('__MANGAVERSE_CHANNEL__', 'mangaverse-channel:nightly');
    const app = await import('../app-channel.js');
    expect(app.currentAppVersion()).toBe('0.2.2-nightly.20261222.41');
    expect(app.currentAppChannel()).toBe('nightly');
  });

  it('is stable when the build names no channel', async () => {
    const app = await import('../app-channel.js');
    expect(app.currentAppChannel()).toBe('stable');
  });

  it.each([
    ['0.2.2-nightly.20261222.41', 'nightly'],
    ['0.2.1', 'stable'],
  ])('takes both from the installed app on desktop: %s', async (version, channel) => {
    const other = channel === 'nightly' ? 'stable' : 'nightly';
    vi.stubGlobal('__MANGAVERSE_CHANNEL__', `mangaverse-channel:${other}`);
    vi.stubGlobal('mangaversePlatform', { appVersion: version });
    const app = await import('../app-channel.js');
    expect(app.currentAppVersion()).toBe(version);
    expect(app.currentAppChannel()).toBe(channel);
  });
});
