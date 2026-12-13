import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as InstallGuidanceModuleShape from '../install-guidance.js';

type InstallGuidanceModule = typeof InstallGuidanceModuleShape;

const DISMISS_KEY = 'mangaverse.install-guidance.dismissed';
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const MAC_SAFARI_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

/** Fresh module instance per load: guidance state and resolution are module-level. */
async function loadGuidance(): Promise<InstallGuidanceModule> {
  vi.resetModules();
  return import('../install-guidance.js');
}

async function flushMicrotasks(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function stubNavigator(overrides: {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  persist?: () => Promise<boolean>;
}) {
  vi.stubGlobal('navigator', {
    userAgent: overrides.userAgent ?? DESKTOP_CHROME_UA,
    platform: overrides.platform ?? 'Linux x86_64',
    maxTouchPoints: overrides.maxTouchPoints ?? 0,
    ...(overrides.standalone === undefined ? {} : { standalone: overrides.standalone }),
    storage: overrides.persist === undefined ? {} : { persist: overrides.persist },
  });
}

function stubMatchMedia(standalone: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: standalone && query === '(display-mode: standalone)',
    media: query,
    addEventListener: vi.fn<(...args: never[]) => unknown>(),
    removeEventListener: vi.fn<(...args: never[]) => unknown>(),
  }));
}

function installPromptEvent(prompt: () => Promise<void>) {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  Object.defineProperty(event, 'prompt', { value: prompt });
  const preventDefault = vi.spyOn(event, 'preventDefault');
  return { event, preventDefault };
}

beforeEach(() => {
  localStorage.clear();
  stubNavigator({});
  stubMatchMedia(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('install guidance state', () => {
  it('Given the server render, When reading guidance, Then the stable none state is served', async () => {
    const guidance = await loadGuidance();

    expect(guidance.getServerInstallGuidance()).toEqual({ kind: 'none', dismissed: false });
    expect(guidance.getServerInstallGuidance()).toBe(guidance.getServerInstallGuidance());
    expect(guidance.getInstallGuidance()).toEqual({ kind: 'none', dismissed: false });
  });

  it('Given a desktop browser that is not standalone and has no deferred prompt, Then kind stays none', async () => {
    const guidance = await loadGuidance();
    const listener = vi.fn<(...args: never[]) => unknown>();
    const unsubscribe = guidance.subscribeToInstallGuidance(listener);

    await flushMicrotasks();

    expect(guidance.getInstallGuidance()).toEqual({ kind: 'none', dismissed: false });
    expect(listener).toHaveBeenCalled();
    unsubscribe();
  });

  it('Given a previous dismissal in localStorage, When resolving, Then dismissed is restored', async () => {
    localStorage.setItem(DISMISS_KEY, '1');
    const guidance = await loadGuidance();
    guidance.subscribeToInstallGuidance(() => undefined);

    await flushMicrotasks();

    expect(guidance.getInstallGuidance()).toEqual({ kind: 'none', dismissed: true });
  });

  it('Given a storage value other than 1, When resolving, Then dismissed stays false', async () => {
    localStorage.setItem(DISMISS_KEY, '0');
    const guidance = await loadGuidance();
    guidance.subscribeToInstallGuidance(() => undefined);

    await flushMicrotasks();

    expect(guidance.getInstallGuidance().dismissed).toBe(false);
  });

  it('Given localStorage throws on read, When resolving, Then dismissed falls back to false', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    const guidance = await loadGuidance();
    guidance.subscribeToInstallGuidance(() => undefined);

    await flushMicrotasks();

    expect(guidance.getInstallGuidance()).toEqual({ kind: 'none', dismissed: false });
  });

  it('Given an iPhone user agent, When resolving, Then the iOS guidance kind is offered', async () => {
    stubNavigator({ userAgent: IPHONE_UA, platform: 'iPhone' });
    const guidance = await loadGuidance();
    guidance.subscribeToInstallGuidance(() => undefined);

    await flushMicrotasks();

    expect(guidance.getInstallGuidance()).toEqual({ kind: 'ios', dismissed: false });
  });

  it('Given iPadOS reporting a desktop Mac agent with touch, Then it still counts as iOS', async () => {
    stubNavigator({ userAgent: MAC_SAFARI_UA, platform: 'MacIntel', maxTouchPoints: 5 });
    const guidance = await loadGuidance();
    guidance.subscribeToInstallGuidance(() => undefined);

    await flushMicrotasks();

    expect(guidance.getInstallGuidance().kind).toBe('ios');
  });

  it('Given a desktop Mac with no touch points, Then it is not treated as iOS', async () => {
    stubNavigator({ userAgent: MAC_SAFARI_UA, platform: 'MacIntel', maxTouchPoints: 0 });
    const guidance = await loadGuidance();
    guidance.subscribeToInstallGuidance(() => undefined);

    await flushMicrotasks();

    expect(guidance.getInstallGuidance().kind).toBe('none');
  });

  it('Given standalone display mode, When resolving, Then no guidance even on iOS', async () => {
    stubNavigator({ userAgent: IPHONE_UA, platform: 'iPhone' });
    stubMatchMedia(true);
    const guidance = await loadGuidance();
    guidance.subscribeToInstallGuidance(() => undefined);

    await flushMicrotasks();

    expect(guidance.getInstallGuidance().kind).toBe('none');
  });

  it('Given the legacy navigator.standalone flag, When resolving, Then no guidance is offered', async () => {
    stubNavigator({ userAgent: IPHONE_UA, platform: 'iPhone', standalone: true });
    const guidance = await loadGuidance();
    guidance.subscribeToInstallGuidance(() => undefined);

    await flushMicrotasks();

    expect(guidance.getInstallGuidance().kind).toBe('none');
  });
});

describe('dismissal', () => {
  it('Given active guidance, When dismissing, Then state flips, listeners fire, and storage records it', async () => {
    stubNavigator({ userAgent: IPHONE_UA, platform: 'iPhone' });
    const guidance = await loadGuidance();
    const listener = vi.fn<(...args: never[]) => unknown>();
    guidance.subscribeToInstallGuidance(listener);
    await flushMicrotasks();
    listener.mockClear();

    guidance.dismissInstallGuidance();
    await flushMicrotasks();

    expect(guidance.getInstallGuidance()).toEqual({ kind: 'ios', dismissed: true });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(DISMISS_KEY)).toBe('1');
  });

  it('Given storage throws on write, When dismissing, Then the in-memory dismissal still applies', async () => {
    const guidance = await loadGuidance();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });

    guidance.dismissInstallGuidance();
    await flushMicrotasks();

    expect(guidance.getInstallGuidance().dismissed).toBe(true);
  });

  it('Given an unsubscribed listener, When dismissing, Then it is not called again', async () => {
    const guidance = await loadGuidance();
    const listener = vi.fn<(...args: never[]) => unknown>();
    const unsubscribe = guidance.subscribeToInstallGuidance(listener);
    await flushMicrotasks();
    listener.mockClear();
    unsubscribe();

    guidance.dismissInstallGuidance();

    expect(listener).not.toHaveBeenCalled();
    expect(guidance.getInstallGuidance().dismissed).toBe(true);
  });
});

describe('deferred install prompt', () => {
  it('Given the prompt event arrives before resolution, When resolving, Then kind becomes prompt', async () => {
    const guidance = await loadGuidance();
    guidance.startInstallGuidance();
    guidance.subscribeToInstallGuidance(() => undefined);
    const prompt = vi.fn<() => Promise<unknown>>(async () => undefined);
    const { event, preventDefault } = installPromptEvent(prompt);
    window.dispatchEvent(event);

    await flushMicrotasks();

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(guidance.getInstallGuidance()).toEqual({ kind: 'prompt', dismissed: false });
  });

  it('Given the prompt event arrives after resolution, Then kind becomes prompt without a resubscribe', async () => {
    const guidance = await loadGuidance();
    guidance.startInstallGuidance();
    guidance.subscribeToInstallGuidance(() => undefined);
    await flushMicrotasks();
    expect(guidance.getInstallGuidance().kind).toBe('none');

    window.dispatchEvent(installPromptEvent(async () => undefined).event);
    await flushMicrotasks();

    expect(guidance.getInstallGuidance().kind).toBe('prompt');
  });

  it('Given guidance was dismissed, When the prompt event arrives, Then the prompt stays hidden', async () => {
    const guidance = await loadGuidance();
    guidance.startInstallGuidance();
    guidance.subscribeToInstallGuidance(() => undefined);
    await flushMicrotasks();
    guidance.dismissInstallGuidance();

    window.dispatchEvent(installPromptEvent(async () => undefined).event);
    await flushMicrotasks();

    expect(guidance.getInstallGuidance()).toEqual({ kind: 'none', dismissed: true });
  });

  it('Given standalone mode, When the prompt event arrives, Then the prompt stays hidden', async () => {
    stubMatchMedia(true);
    const guidance = await loadGuidance();
    guidance.startInstallGuidance();
    guidance.subscribeToInstallGuidance(() => undefined);
    await flushMicrotasks();

    window.dispatchEvent(installPromptEvent(async () => undefined).event);
    await flushMicrotasks();

    expect(guidance.getInstallGuidance().kind).toBe('none');
  });

  it('Given a deferred prompt, When promptInstall runs, Then it prompts once and clears the kind', async () => {
    const guidance = await loadGuidance();
    guidance.startInstallGuidance();
    guidance.subscribeToInstallGuidance(() => undefined);
    const prompt = vi.fn<() => Promise<unknown>>(async () => undefined);
    window.dispatchEvent(installPromptEvent(prompt).event);
    await flushMicrotasks();
    expect(guidance.getInstallGuidance().kind).toBe('prompt');

    await guidance.promptInstall();
    await guidance.promptInstall();

    expect(prompt).toHaveBeenCalledTimes(1);
    expect(guidance.getInstallGuidance().kind).toBe('none');
  });

  it('Given the browser prompt rejects, When promptInstall runs, Then it still clears the deferred prompt', async () => {
    const guidance = await loadGuidance();
    guidance.startInstallGuidance();
    guidance.subscribeToInstallGuidance(() => undefined);
    const prompt = vi.fn<() => Promise<unknown>>(async () => {
      throw new Error('user gesture required');
    });
    window.dispatchEvent(installPromptEvent(prompt).event);
    await flushMicrotasks();

    await guidance.promptInstall();

    expect(prompt).toHaveBeenCalledTimes(1);
    expect(guidance.getInstallGuidance().kind).toBe('none');
  });

  it('Given no deferred prompt, When promptInstall runs, Then nothing changes', async () => {
    const guidance = await loadGuidance();

    await guidance.promptInstall();

    expect(guidance.getInstallGuidance()).toEqual({ kind: 'none', dismissed: false });
  });
});

describe('startInstallGuidance', () => {
  it('Given a storage persist grant, When starting, Then persist is requested once', async () => {
    const persist = vi.fn<() => Promise<unknown>>(async () => true);
    stubNavigator({ persist });
    const guidance = await loadGuidance();

    guidance.startInstallGuidance();
    await flushMicrotasks();

    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('Given persist rejects, When starting, Then the rejection is swallowed', async () => {
    const persist = vi.fn<() => Promise<unknown>>(async () => {
      throw new Error('denied');
    });
    stubNavigator({ persist });
    const guidance = await loadGuidance();

    guidance.startInstallGuidance();
    await flushMicrotasks();

    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('Given no window, When starting, Then it returns without touching storage', async () => {
    const persist = vi.fn<() => Promise<unknown>>(async () => true);
    stubNavigator({ persist });
    const guidance = await loadGuidance();
    vi.stubGlobal('window', undefined);

    guidance.startInstallGuidance();

    expect(persist).not.toHaveBeenCalled();
  });
});
