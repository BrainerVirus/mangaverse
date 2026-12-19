import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { applyThemeToRoot, buildThemeCssVariables } from './apply-theme.js';
import {
  THEME_PAINT_SNAPSHOT_KEY,
  serializeThemePaintSnapshot,
  writeThemePaintSnapshot,
} from './paint-snapshot.js';
import { resolveThemeAppearance } from './resolve-theme.js';

const sakura = { appearance: 'light', background: '#fff5f7', foreground: '#3b1f2b' } as const;
const amoled = { appearance: 'dark', background: '#000000', foreground: '#f5f5f5' } as const;

function store(raw: string): void {
  window.localStorage.setItem(THEME_PAINT_SNAPSHOT_KEY, raw);
}

function stored(): string | null {
  return window.localStorage.getItem(THEME_PAINT_SNAPSHOT_KEY);
}

const BOOT_SCRIPT = readFileSync(
  join(import.meta.dirname, '../../../public/theme-boot.js'),
  'utf8',
);

/** Runs the shipped head script exactly as the browser would: a classic script in global scope. */
async function runBootScript(): Promise<void> {
  // oxlint-disable-next-line typescript/no-implied-eval -- the test evaluates the shipped classic boot script exactly as the browser loads it
  new Function(BOOT_SCRIPT)();
  await Promise.resolve();
  await Promise.resolve();
}

/** `applyThemeToRoot` persists on a microtask; wait for it before reading storage. */
async function flushSnapshotWrite(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.className = '';
  document.documentElement.removeAttribute('style');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('writeThemePaintSnapshot', () => {
  it('stores one flat namespaced string', async () => {
    await writeThemePaintSnapshot(sakura);

    expect(stored()).toBe('light|#fff5f7|#3b1f2b');
  });

  it('does not reject when the write is refused', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });

    await expect(writeThemePaintSnapshot(sakura)).resolves.toBeUndefined();
  });
});

interface FakeRoot {
  readonly dark: boolean[];
  readonly properties: Record<string, string>;
}

/**
 * Runs the shipped script against a fake document and storage (parameters shadow the
 * globals), so the pinned key and format are the only things it can see.
 */
async function runAgainstFakes(stored: string | null): Promise<{
  root: FakeRoot;
  keysRead: string[];
}> {
  const root: FakeRoot = { dark: [], properties: {} };
  const keysRead: string[] = [];
  const fakeDocument = {
    documentElement: {
      classList: { toggle: (_name: string, force: boolean) => root.dark.push(force) },
      style: {
        setProperty: (name: string, value: string) => {
          root.properties[name] = value;
        },
      },
    },
  };
  const fakeStorage = {
    getItem: (key: string) => {
      keysRead.push(key);
      return key === THEME_PAINT_SNAPSHOT_KEY ? stored : null;
    },
  };
  // oxlint-disable-next-line typescript/no-implied-eval -- the test runs the shipped classic boot script with a fake global document and localStorage
  new Function('document', 'localStorage', BOOT_SCRIPT)(fakeDocument, fakeStorage);
  await Promise.resolve();
  await Promise.resolve();
  return { root, keysRead };
}

describe('public/theme-boot.js', () => {
  it('is a plain classic script: no modules, no imports', () => {
    expect(BOOT_SCRIPT).not.toMatch(/^\s*(import|export)\b/m);
  });

  it.each([sakura, amoled])(
    'reads the key and format the serializer writes ($appearance)',
    async (snapshot) => {
      const { root, keysRead } = await runAgainstFakes(serializeThemePaintSnapshot(snapshot));

      // The canvas paint reads its own key; the font preload reads the saved theme id.
      expect(keysRead).toEqual([THEME_PAINT_SNAPSHOT_KEY, 'themeId']);
      expect(root.dark).toEqual([snapshot.appearance === 'dark']);
      expect(root.properties).toEqual({
        '--background': snapshot.background,
        '--foreground': snapshot.foreground,
      });
    },
  );

  it.each([
    ['nothing stored', null],
    ['an empty string', ''],
    ['JSON-looking text', '{"appearance":"dark"}'],
    ['an unknown appearance', 'sepia|#fff|#000'],
    ['a missing field', 'dark|#000'],
    ['an empty colour', 'dark||#fff'],
    ['an extra field', 'dark|#000|#fff|#123'],
  ])('touches nothing for %s', async (_label, raw) => {
    const { root } = await runAgainstFakes(raw);

    expect(root.dark).toEqual([]);
    expect(root.properties).toEqual({});
  });

  it('paints the real document from storage before any render', async () => {
    store(serializeThemePaintSnapshot(amoled));

    await runBootScript();

    const root = document.documentElement;
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.style.getPropertyValue('--background')).toBe('#000000');
    expect(root.style.getPropertyValue('--foreground')).toBe('#f5f5f5');
    expect(root.style.length).toBe(2);
  });

  it('removes a stale dark class for a light snapshot', async () => {
    document.documentElement.classList.add('dark');
    store(serializeThemePaintSnapshot(sakura));

    await runBootScript();

    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--background')).toBe('#fff5f7');
  });

  it('does not throw or reject when storage is blocked', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const unhandled = vi.fn<() => void>();
    process.on('unhandledRejection', unhandled);

    await runBootScript();
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off('unhandledRejection', unhandled);

    expect(unhandled).not.toHaveBeenCalled();
    expect(document.documentElement.className).toBe('');
  });
});

describe('public/theme-boot.js display font preload', () => {
  const MAP = JSON.stringify({ 'hanko-pop': '/assets/dela.woff2', gekiga: '/assets/anton.woff2' });

  function runPreload(themeId: string | null, manifest: string | null): HTMLLinkElement[] {
    const links: HTMLLinkElement[] = [];
    const fakeDocument = {
      documentElement: { classList: { toggle: () => 0 }, style: { setProperty: () => undefined } },
      getElementById: (id: string) =>
        id === 'display-font-preloads' && manifest !== null ? { textContent: manifest } : null,
      createElement: () => ({}) as HTMLLinkElement,
      head: { appendChild: (link: HTMLLinkElement) => links.push(link) },
    };
    const fakeStorage = { getItem: (key: string) => (key === 'themeId' ? themeId : null) };
    // oxlint-disable-next-line typescript/no-implied-eval -- the test runs the shipped classic boot script with a fake global document and localStorage
    new Function('document', 'localStorage', BOOT_SCRIPT)(fakeDocument, fakeStorage);
    return links;
  }

  it('preloads the saved theme face as a same-origin font', async () => {
    const links = runPreload('gekiga', MAP);
    await Promise.resolve();

    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      rel: 'preload',
      as: 'font',
      type: 'font/woff2',
      crossOrigin: 'anonymous',
      href: '/assets/anton.woff2',
    });
  });

  it('preloads the default theme face when no theme is saved', async () => {
    const links = runPreload(null, MAP);
    await Promise.resolve();

    expect(links.map((link) => link.href)).toEqual(['/assets/dela.woff2']);
  });

  it.each([
    ['a theme with no listed face', 'inter-classic', MAP],
    ['no manifest', 'gekiga', null],
    ['a malformed manifest', 'gekiga', '{nope'],
  ])('adds nothing for %s', async (_label, themeId, manifest) => {
    const links = runPreload(themeId, manifest);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(links).toEqual([]);
  });
});

describe('applyThemeToRoot snapshot', () => {
  it.each([
    { themeId: 'sakura', dark: false },
    { themeId: 'amoled-black', dark: true },
    { themeId: 'cyberpunk', dark: true },
  ])('persists the first-paint values for $themeId', async (settings) => {
    const root = document.createElement('html');

    applyThemeToRoot(root, settings);
    await flushSnapshotWrite();

    const variables = buildThemeCssVariables(settings);
    expect(stored()).toBe(
      serializeThemePaintSnapshot({
        appearance: resolveThemeAppearance(settings),
        background: variables['--background'],
        foreground: variables['--foreground'],
      }),
    );
  });

  it('overwrites the boot values with the full theme and no residue', async () => {
    store(serializeThemePaintSnapshot(sakura));
    await runBootScript();
    const root = document.documentElement;

    applyThemeToRoot(root, { themeId: 'amoled-black', dark: true });

    const variables = buildThemeCssVariables({ themeId: 'amoled-black', dark: true });
    expect(root.style.getPropertyValue('--background')).toBe(variables['--background']);
    expect(root.style.getPropertyValue('--foreground')).toBe(variables['--foreground']);
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.classList.contains('light')).toBe(false);
  });

  it('replaces the snapshot when the theme resets to default', async () => {
    const root = document.createElement('html');
    applyThemeToRoot(root, { themeId: 'sakura', dark: false });
    applyThemeToRoot(root, { themeId: 'default', dark: false });
    await flushSnapshotWrite();

    const variables = buildThemeCssVariables({ themeId: 'default', dark: false });
    expect(stored()?.split('|')[1]).toBe(variables['--background']);
  });
});
