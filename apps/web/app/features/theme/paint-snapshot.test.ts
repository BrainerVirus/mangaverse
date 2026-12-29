import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { applyThemeToRoot, buildThemeCssVariables } from './apply-theme.js';
import { resolveThemeDefinitionForSettings } from './apply-theme.js';
import { resolveBrandColors } from './brand-colors.js';
import { buildThemeMaterialVariables } from './material.js';
import {
  THEME_BRAND_SNAPSHOT_KEY,
  THEME_PAINT_SNAPSHOT_KEY,
  serializeThemeBrandSnapshot,
  serializeThemePaintSnapshot,
  writeThemeBrandSnapshot,
  writeThemePaintSnapshot,
} from './paint-snapshot.js';
import { resolveThemeAppearance, resolveThemePet } from './resolve-theme.js';
import { TAB_ICON_KEY } from './tab-icon.js';

const sakura = { appearance: 'light', background: '#fff5f7', foreground: '#3b1f2b' } as const;
const amoled = { appearance: 'dark', background: '#000000', foreground: '#f5f5f5' } as const;
const neonBrand = {
  pet: 'kiko',
  tile: '#00e5ff',
  ink: '#0d0c1d',
  paper: '#f5f0ff',
  radius: '12px',
} as const;

function store(raw: string): void {
  window.localStorage.setItem(THEME_PAINT_SNAPSHOT_KEY, raw);
}

function stored(): string | null {
  return window.localStorage.getItem(THEME_PAINT_SNAPSHOT_KEY);
}

function storeBrand(raw: string): void {
  window.localStorage.setItem(THEME_BRAND_SNAPSHOT_KEY, raw);
}

function storedBrand(): string | null {
  return window.localStorage.getItem(THEME_BRAND_SNAPSHOT_KEY);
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
  delete document.documentElement.dataset.pet;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('writeThemePaintSnapshot', () => {
  it('stores one flat namespaced string', async () => {
    await writeThemePaintSnapshot(sakura);

    expect(stored()).toBe('light|#fff5f7|#3b1f2b');
  });

  it('stores the saved theme edge width so borders keep their first-paint size', async () => {
    await writeThemePaintSnapshot({ ...sakura, edgeWidth: '1.5px' });

    expect(stored()).toBe('light|#fff5f7|#3b1f2b|1.5px');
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
  readonly dataset: Record<string, string>;
}

/**
 * Runs the shipped script against a fake document and storage (parameters shadow the
 * globals), so the pinned key and format are the only things it can see.
 */
async function runAgainstFakes(
  stored: string | null,
  storedBrandRaw: string | null = null,
): Promise<{
  root: FakeRoot;
  keysRead: string[];
}> {
  const root: FakeRoot = { dark: [], properties: {}, dataset: {} };
  const keysRead: string[] = [];
  const fakeDocument = {
    documentElement: {
      dataset: root.dataset,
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
      if (key === THEME_PAINT_SNAPSHOT_KEY) return stored;
      if (key === THEME_BRAND_SNAPSHOT_KEY) return storedBrandRaw;
      return null;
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

      // The canvas paint and brand snapshot read their own keys, then the tab icon and font preload read theirs.
      expect(keysRead).toEqual([
        THEME_PAINT_SNAPSHOT_KEY,
        THEME_BRAND_SNAPSHOT_KEY,
        TAB_ICON_KEY,
        'themeId',
      ]);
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
    ['an unsafe edge width', 'dark|#000|#fff|calc(1px)'],
    ['an edge width with no unit', 'dark|#000|#fff|2'],
  ])('touches nothing for %s', async (_label, raw) => {
    const { root } = await runAgainstFakes(raw);

    expect(root.dark).toEqual([]);
    expect(root.properties).toEqual({});
  });

  it('applies the saved theme edge width before hydration', async () => {
    const { root } = await runAgainstFakes('dark|#000|#fff|1.5px');

    expect(root.dark).toEqual([true]);
    expect(root.properties).toEqual({
      '--background': '#000',
      '--foreground': '#fff',
      '--edge-width': '1.5px',
    });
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

  it('restores the saved logo pet and brand colours before hydration (#800)', async () => {
    const { root } = await runAgainstFakes(null, serializeThemeBrandSnapshot(neonBrand));

    expect(root.dataset.pet).toBe('kiko');
    expect(root.properties).toEqual({
      '--brand-tile': '#00e5ff',
      '--brand-ink': '#0d0c1d',
      '--brand-paper': '#f5f0ff',
      '--brand-radius': '12px',
    });
  });

  it.each([
    ['an unknown pet', 'pikachu|#00e5ff|#0d0c1d|#f5f0ff|12px'],
    ['a missing field', 'kiko|#00e5ff|#0d0c1d|#f5f0ff'],
    ['a contextual colour', 'kiko|var(--x)|#0d0c1d|#f5f0ff|12px'],
    ['an unsafe radius', 'kiko|#00e5ff|#0d0c1d|#f5f0ff|calc(12px)'],
  ])('ignores a malformed brand snapshot (%s)', async (_label, raw) => {
    const { root } = await runAgainstFakes(null, raw);

    expect(root.dataset).toEqual({});
    expect(root.properties).toEqual({});
  });

  it('paints the real document brand pet and colours from storage before any render (#800)', async () => {
    storeBrand(serializeThemeBrandSnapshot(neonBrand));

    await runBootScript();

    const root = document.documentElement;
    expect(root.dataset.pet).toBe('kiko');
    expect(root.style.getPropertyValue('--brand-tile')).toBe('#00e5ff');
    expect(root.style.getPropertyValue('--brand-ink')).toBe('#0d0c1d');
    expect(root.style.getPropertyValue('--brand-paper')).toBe('#f5f0ff');
    expect(root.style.getPropertyValue('--brand-radius')).toBe('12px');
  });

  it('does not reject when writing the brand snapshot is refused', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });

    await expect(writeThemeBrandSnapshot(neonBrand)).resolves.toBeUndefined();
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

  function runPreload(
    themeId: string | null,
    manifest: string | null,
    root = document.createElement('html'),
  ): HTMLLinkElement[] {
    const links: HTMLLinkElement[] = [];
    const fakeDocument = {
      documentElement: root,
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

  it('applies the saved display face and optical scale synchronously before hydration', async () => {
    const { DISPLAY_FONT_PRELOADS } = await import('../../lib/display-font-preloads.js');
    const root = document.createElement('html');
    const links = runPreload('neon-yatai', JSON.stringify(DISPLAY_FONT_PRELOADS), root);
    expect(root.dataset.displayFont).toBe('chakra-petch');
    expect(root.style.getPropertyValue('--font-display')).toContain('Chakra Petch');
    expect(root.style.getPropertyValue('--font-display-scale')).toBe('1.2');
    expect(links).toHaveLength(1);
  });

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
    const appearance = resolveThemeAppearance(settings);
    const material = buildThemeMaterialVariables(
      resolveThemeDefinitionForSettings(settings),
      appearance,
    );
    expect(stored()).toBe(
      serializeThemePaintSnapshot({
        appearance,
        background: variables['--background'],
        foreground: variables['--foreground'],
        edgeWidth: material['--edge-width'],
      }),
    );
    const brand = resolveBrandColors(settings.themeId, appearance);
    expect(storedBrand()).toBe(
      serializeThemeBrandSnapshot({
        pet: resolveThemePet(settings),
        tile: brand.tile,
        ink: brand.ink,
        paper: brand.paper,
        radius: `${brand.radius}px`,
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

describe('public/theme-boot.js returning reader', () => {
  const setCookie = (value: string) => {
    document.cookie = `mangaverse_onboarding=${value}; Path=/`;
  };

  afterEach(() => {
    document.cookie = 'mangaverse_onboarding=; Path=/; Max-Age=0';
    delete document.documentElement.dataset.returning;
  });

  it.each([
    ['done', true],
    ['setup', false],
  ])('given the routing cookie %s, then data-returning is %s', async (value, expected) => {
    setCookie(value);
    await runBootScript();
    expect(document.documentElement.hasAttribute('data-returning')).toBe(expected);
  });

  it('given a first visit, then data-returning is absent', async () => {
    await runBootScript();
    expect(document.documentElement.hasAttribute('data-returning')).toBe(false);
  });
});
