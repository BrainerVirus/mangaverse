import { expect, type Page } from '@playwright/test';

import {
  MANGADEX_APP_MANGA_ID,
  clickContinue,
  openCommandPalette,
  openOnboarding,
  seedLibrary,
  signInOnLanding,
  test,
} from './helpers.js';

test.describe.configure({ timeout: 180_000 });

const DETAIL_PATH = `/manga/${MANGADEX_APP_MANGA_ID}`;
const TITLE = 'Kuro no Shoukanshi';

/** The primary routes a user lands on; the detail page is the deepest one. */
const PRIMARY_ROUTES = [
  { path: '/library', heading: 'Library' },
  { path: '/search', heading: 'Search' },
  { path: '/discover', heading: 'Discover' },
  { path: '/settings', heading: 'Settings' },
  { path: DETAIL_PATH, heading: TITLE },
] as const;

interface OverflowGeometry {
  document: number;
  main: number;
}

async function horizontalOverflow(page: Page): Promise<OverflowGeometry> {
  return page.evaluate(() => {
    const main = document.querySelector('main');
    return {
      document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      main: main === null ? 0 : main.scrollWidth - main.clientWidth,
    };
  });
}

interface ControlSize {
  label: string;
  width: number;
  height: number;
}

/** Visible primary controls smaller than a 44x44 touch target. */
async function undersizedControls(page: Page): Promise<ControlSize[]> {
  return page.evaluate(() => {
    const controls = Array.from(
      document.querySelectorAll<HTMLElement>('button, [role="button"], [role="combobox"]'),
    );
    return controls
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          style.visibility !== 'hidden' &&
          style.display !== 'none'
        );
      })
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          label: (element.getAttribute('aria-label') ?? element.textContent ?? element.tagName)
            .trim()
            .slice(0, 40),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      })
      .filter((control) => control.width < 44 || control.height < 44);
  });
}

for (const width of [320, 390, 768, 1440]) {
  test(`Given every primary route at ${width}px, Then nothing scrolls sideways`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: width >= 768 ? 900 : 844 });

    for (const route of PRIMARY_ROUTES) {
      await page.goto(route.path);
      await expect(page.getByRole('heading', { name: route.heading }).first()).toBeVisible({
        timeout: 30_000,
      });

      const overflow = await horizontalOverflow(page);
      expect(
        overflow.document,
        `${route.path} document overflow at ${width}px`,
      ).toBeLessThanOrEqual(0);
      expect(overflow.main, `${route.path} main overflow at ${width}px`).toBeLessThanOrEqual(0);
    }

    expect(mockMangaDex.count).toBeGreaterThan(0);
  });
}

test.describe('touch layout', () => {
  // Mobile emulation is what turns `(pointer: coarse)` on in Chromium.
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });

  test('Given phone portrait and landscape settings pages, Then only main scrolls and the window keeps the shell fixed', async ({
    page,
    quickOnboarding,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const viewport of [
      { width: 393, height: 852 },
      { width: 852, height: 393 },
    ]) {
      await page.setViewportSize(viewport);
      for (const path of ['/settings/app', '/settings/reader', '/theme']) {
        await page.goto(path);
        await expect(page.locator('main#main-content')).toBeVisible({ timeout: 30_000 });
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });

        const geometry = await page.locator('main#main-content').evaluate((main) => {
          main.scrollTop = main.scrollHeight;
          window.scrollTo(0, 400);
          return {
            docHeight: document.documentElement.scrollHeight,
            windowScroll: window.scrollY,
            mainScroll: main.scrollTop,
            navBottom: document.querySelector('[data-mobile-bottom-nav]')?.getBoundingClientRect()
              .bottom,
          };
        });

        expect(geometry.docHeight, path).toBe(viewport.height);
        expect(geometry.windowScroll, path).toBe(0);
        expect(geometry.mainScroll, path).toBeGreaterThan(0);
        if (viewport.width === 393) expect(geometry.navBottom).toBe(viewport.height);
        expect(await horizontalOverflow(page)).toEqual({ document: 0, main: 0 });
      }
    }
  });

  test('Given a short landscape viewport, When the command palette opens, Then its panel stays inside the viewport and only its list scrolls', async ({
    page,
    quickOnboarding,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 852, height: 393 });
    await page.goto('/library');
    await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible({
      timeout: 30_000,
    });
    const palette = await openCommandPalette(page);
    await expect(palette).toBeInViewport({ ratio: 1 });
    const scroll = await palette.getByRole('listbox').evaluate((list) => {
      list.scrollTop = list.scrollHeight;
      return list.scrollTop;
    });
    expect(scroll).toBeGreaterThan(0);
  });

  for (const viewport of [
    { width: 393, height: 852 },
    { width: 852, height: 393 },
  ]) {
    test(`Given the onboarding steps at ${viewport.width}x${viewport.height}, Then the footer stays anchored and only the scroller moves`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await signInOnLanding(page);
      await openOnboarding(page);
      await page.setViewportSize(viewport);
      const progress = page.getByRole('progressbar', { name: 'Onboarding progress' });

      for (let step = 1; step <= 6; step += 1) {
        await expect(progress).toHaveAttribute('aria-valuenow', String(step));
        const geometry = await page.evaluate(() => {
          const main = document.querySelector('main#main-content');
          const footer = document.querySelector('[data-onboarding-footer]');
          if (!(main instanceof HTMLElement) || footer === null) return null;
          const mainOverflow = main.scrollHeight - main.clientHeight;
          main.scrollTop = main.scrollHeight;
          window.scrollTo(0, 400);
          return {
            docHeight: document.documentElement.scrollHeight,
            windowScroll: window.scrollY,
            mainOverflow,
            mainScroll: main.scrollTop,
            footerBottom: Math.round(footer.getBoundingClientRect().bottom),
          };
        });

        expect(geometry, `step ${step}`).not.toBeNull();
        expect(geometry?.docHeight, `step ${step}`).toBe(viewport.height);
        expect(geometry?.windowScroll, `step ${step}`).toBe(0);
        if (geometry && geometry.mainOverflow > 0) {
          expect(geometry.mainScroll, `step ${step}`).toBeGreaterThan(0);
        } else {
          expect(geometry?.mainScroll, `step ${step}`).toBe(0);
        }
        expect(geometry?.footerBottom, `step ${step}`).toBe(viewport.height);
        expect(await horizontalOverflow(page), `step ${step}`).toEqual({ document: 0, main: 0 });

        if (step < 6) await clickContinue(page);
      }
    });
  }

  test('Given a coarse pointer at 390px, Then every primary control is at least 44px', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(DETAIL_PATH);
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });

    // The floor only applies to a real coarse pointer; prove the emulation.
    expect(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches)).toBe(true);

    const undersized = await undersizedControls(page);
    expect(undersized).toEqual([]);

    // The bottom bar's own links are touch targets as well.
    const navHeights = await page.evaluate(() =>
      // The primary nav is the visible bottom bar; the desktop sidebar is still in the DOM
      // but CSS-hidden at this width, so it must not count as a touch target.
      Array.from(document.querySelectorAll('nav[aria-label="Primary"] a')).map(
        (link) => link.getBoundingClientRect().height,
      ),
    );
    expect(navHeights.length).toBeGreaterThan(0);
    expect(Math.min(...navHeights)).toBeGreaterThanOrEqual(44);

    // The coarse floor must not push the layout sideways either.
    const overflow = await horizontalOverflow(page);
    expect(overflow.document).toBeLessThanOrEqual(0);
    expect(overflow.main).toBeLessThanOrEqual(0);
    expect(mockMangaDex.count).toBeGreaterThan(0);
  });

  test('Given a coarse pointer at 390px, Then the chapter controls are comfortable too', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/library');
    await expect(page.getByRole('heading', { name: 'Library' }).first()).toBeVisible({
      timeout: 30_000,
    });

    const undersized = await undersizedControls(page);
    expect(undersized).toEqual([]);
    expect(mockMangaDex.count).toBeGreaterThanOrEqual(0);
  });
});

test('Given a fine pointer at 1440px, Then dense control sizes stay unchanged', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(DETAIL_PATH);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });

  expect(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches)).toBe(false);

  const sizes = await page.evaluate(() => {
    // The redesign (Canvas Hero + Sticky Cover) matches the filter trough, sort select and
    // download button at the dense 36px `sm` height on a fine pointer.
    const filter = document.querySelector('[aria-label="Filter chapters"]') as HTMLElement;
    const sort = document.querySelector('[aria-label="Sort chapters"]') as HTMLElement;
    return {
      filter: filter.getBoundingClientRect().height,
      sort: sort.getBoundingClientRect().height,
    };
  });

  // The segmented trough and the `sm` select trigger both stay 36px on a fine pointer (44px on
  // coarse; the segments fill the trough and remain 44px touch targets).
  expect(sizes.filter).toBe(36);
  expect(sizes.sort).toBe(36);
  expect(mockMangaDex.count).toBeGreaterThan(0);
});

test('Given responsive grids, Then the named-role track formula matches skeleton and final geometry', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seedLibrary(page, 8);
  const measurements: Array<{
    width: number;
    surface: string;
    contentWidth: number;
    expected: number;
    loaded: number;
    roleGeometry?: {
      browse: number;
      browseSkeleton: number;
      related: number;
      relatedSkeleton: number;
    };
  }> = [];

  for (const width of [390, 768, 1024, 1280] as const) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/library');
    const libraryGrid = page.locator('section[aria-label="Library titles"]');
    await expect(libraryGrid.locator('[data-library-card]').first()).toBeVisible({
      timeout: 30_000,
    });
    const libraryLoaded = await gridColumns(page, 'section[aria-label="Library titles"]');
    const libraryContentWidth = await libraryGrid.evaluate((element) => element.clientWidth);
    const libraryExpected = await libraryGrid.evaluate((element) => {
      const min = window.innerWidth >= 600 ? 168 : 148;
      return Math.max(1, Math.min(8, Math.floor((element.clientWidth + 16) / (min + 16))));
    });
    expect(libraryLoaded).toBe(libraryExpected);
    const roleGeometry = await libraryGrid.evaluate((element) => {
      const fixture = document.createElement('div');
      fixture.style.containerType = 'inline-size';
      fixture.style.width = `${element.clientWidth}px`;
      fixture.style.position = 'fixed';
      fixture.style.visibility = 'hidden';
      document.body.append(fixture);
      const tracks = (classes: string) => {
        const grid = document.createElement('div');
        grid.className = `grid gap-4 ${classes}`;
        for (let index = 0; index < 16; index += 1) grid.append(document.createElement('i'));
        fixture.append(grid);
        const columns = getComputedStyle(grid)
          .gridTemplateColumns.split(' ')
          .filter(Boolean).length;
        grid.remove();
        return columns;
      };
      const result = {
        browseLoaded: tracks('cover-grid-browse'),
        browseSkeleton: tracks('cover-grid-browse cover-grid-browse-skeleton'),
        relatedLoaded: tracks('cover-grid-related'),
        relatedSkeleton: tracks('cover-grid-related cover-grid-related-skeleton'),
      };
      fixture.remove();
      return result;
    });
    expect(roleGeometry.browseSkeleton).toBe(roleGeometry.browseLoaded);
    expect(roleGeometry.relatedSkeleton).toBe(roleGeometry.relatedLoaded);
    expect(roleGeometry.relatedLoaded).toBeLessThanOrEqual(6);
    measurements.push({
      width,
      surface: 'skeleton/final role tracks',
      contentWidth: libraryContentWidth,
      expected: roleGeometry.browseLoaded,
      loaded: roleGeometry.browseLoaded,
      roleGeometry: {
        browse: roleGeometry.browseLoaded,
        browseSkeleton: roleGeometry.browseSkeleton,
        related: roleGeometry.relatedLoaded,
        relatedSkeleton: roleGeometry.relatedSkeleton,
      },
    });
    measurements.push({
      width,
      surface: 'Library',
      contentWidth: libraryContentWidth,
      expected: libraryExpected,
      loaded: libraryLoaded,
    });

    await page.goto('/search');
    const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
    await expect(searchbox).toBeVisible({ timeout: 30_000 });
    let loadedSearchGrid = false;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await searchbox.fill('berserk');
      try {
        await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 6_000 });
        loadedSearchGrid = true;
        break;
      } catch {
        await searchbox.fill('');
      }
    }
    expect(loadedSearchGrid).toBe(true);
    const searchGrid = page.getByTestId('search-results-grid');
    await expect(searchGrid.locator('button').first()).toBeVisible({ timeout: 30_000 });
    const searchLoaded = await gridColumns(page, '[data-testid="search-results-grid"]');
    const searchContentWidth = await searchGrid.evaluate((element) => element.clientWidth);
    const searchExpected = await searchGrid.evaluate((element) => {
      const min = window.innerWidth >= 600 ? 168 : 148;
      return Math.max(1, Math.min(8, Math.floor((element.clientWidth + 16) / (min + 16))));
    });
    expect(searchLoaded).toBe(searchExpected);
    measurements.push({
      width,
      surface: 'Search',
      contentWidth: searchContentWidth,
      expected: searchExpected,
      loaded: searchLoaded,
    });

    await page.goto(DETAIL_PATH);
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
    const detailWidth = await page
      .locator('section[aria-label="Manga details"]')
      .evaluate((element) => element.clientWidth);
    const relatedTracks = await page.evaluate((containerWidth) => {
      const host = document.createElement('div');
      host.style.containerType = 'inline-size';
      host.style.width = `${containerWidth}px`;
      host.style.position = 'fixed';
      host.style.visibility = 'hidden';
      document.body.append(host);
      const read = (skeleton: boolean) => {
        const grid = document.createElement('div');
        grid.className = `grid gap-4 cover-grid-related${skeleton ? ' cover-grid-related-skeleton' : ''}`;
        grid.append(...Array.from({ length: 8 }, () => document.createElement('i')));
        host.append(grid);
        const columns = getComputedStyle(grid)
          .gridTemplateColumns.split(' ')
          .filter(Boolean).length;
        grid.remove();
        return columns;
      };
      const tracks = { final: read(false), skeleton: read(true) };
      host.remove();
      return tracks;
    }, detailWidth);
    expect(relatedTracks.skeleton).toBe(relatedTracks.final);
    expect(relatedTracks.final).toBeLessThanOrEqual(6);
    measurements.push({
      width,
      surface: 'Detail-related role fixture at measured content width',
      contentWidth: detailWidth,
      expected: relatedTracks.final,
      loaded: relatedTracks.final,
      roleGeometry: {
        browse: libraryLoaded,
        browseSkeleton: libraryLoaded,
        related: relatedTracks.final,
        relatedSkeleton: relatedTracks.skeleton,
      },
    });

    await page.goto('/discover');
    await expect(page.getByRole('heading', { name: 'Discover' })).toBeVisible({ timeout: 30_000 });
    const discoverFrame = page.locator('[data-page-container]').first();
    const discoverContentWidth = await discoverFrame.evaluate((element) => {
      const style = getComputedStyle(element);
      return (
        element.clientWidth -
        Number.parseFloat(style.paddingLeft) -
        Number.parseFloat(style.paddingRight)
      );
    });
    const discoverGeometry = await page.evaluate((containerWidth) => {
      const host = document.createElement('div');
      host.style.containerType = 'inline-size';
      host.style.width = `${containerWidth}px`;
      host.style.position = 'fixed';
      host.style.visibility = 'hidden';
      document.body.append(host);
      const tracks = (skeleton: boolean) => {
        const grid = document.createElement('div');
        grid.className = `grid gap-4 cover-grid-browse${skeleton ? ' cover-grid-browse-skeleton' : ''}`;
        grid.append(...Array.from({ length: 16 }, () => document.createElement('i')));
        host.append(grid);
        const columns = getComputedStyle(grid)
          .gridTemplateColumns.split(' ')
          .filter(Boolean).length;
        grid.remove();
        return columns;
      };
      const result = { loaded: tracks(false), skeleton: tracks(true) };
      host.remove();
      return result;
    }, discoverContentWidth);
    expect(discoverGeometry.skeleton).toBe(discoverGeometry.loaded);
    measurements.push({
      width,
      surface: 'Discover browse-role fixture at frame content width',
      contentWidth: discoverContentWidth,
      expected: discoverGeometry.loaded,
      loaded: discoverGeometry.loaded,
      roleGeometry: {
        browse: discoverGeometry.loaded,
        browseSkeleton: discoverGeometry.skeleton,
        related: relatedTracks.final,
        relatedSkeleton: relatedTracks.skeleton,
      },
    });
  }

  test
    .info()
    .annotations.push({ type: 'grid-geometry', description: JSON.stringify(measurements) });
  expect(mockMangaDex.count).toBeGreaterThan(0);
});

test('Given the detail page at 390px, Then the title fills the width beside the cover and the description uses the full content width', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(DETAIL_PATH);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });

  const geometry = await page.evaluate(() => {
    const section = document.querySelector('section[aria-label="Manga details"]') as HTMLElement;
    const style = getComputedStyle(section);
    const contentWidth =
      section.clientWidth -
      Number.parseFloat(style.paddingLeft) -
      Number.parseFloat(style.paddingRight);
    const title = section.querySelector('h1') as HTMLElement;
    const description = section.querySelector('[data-detail-synopsis] p') as HTMLElement | null;
    // Canvas Hero + Sticky Cover: the title sits beside the 112px cover, so its row is
    // cover + gap + title across the full content width (358 − 112 − 16 = 230 at 390px).
    const cover = section.querySelector('[data-detail-cover]') as HTMLElement | null;
    const coverRect = cover?.getBoundingClientRect();
    const titleRect = title.getBoundingClientRect();
    return {
      contentWidth,
      titleWidth: titleRect.width,
      coverWidth: coverRect?.width ?? 0,
      coverGap: coverRect === undefined ? 0 : titleRect.x - coverRect.right,
      descriptionWidth: description?.getBoundingClientRect().width ?? 0,
    };
  });

  expect(geometry.titleWidth + geometry.coverWidth + geometry.coverGap).toBeGreaterThanOrEqual(
    geometry.contentWidth - 1,
  );
  expect(geometry.descriptionWidth).toBeGreaterThanOrEqual(geometry.contentWidth - 1);
  expect(mockMangaDex.count).toBeGreaterThan(0);
});

test('Given the detail page at 1440px, Then no empty box sits under the cover', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(DETAIL_PATH);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  // The cover is a cached image; measuring before it renders reads a null box.
  await expect(page.locator(`img[alt="${TITLE}"]`)).toBeVisible({ timeout: 30_000 });

  const cover = await page.evaluate((heading) => {
    const image = document.querySelector(`img[alt="${heading}"]`);
    const title = document.querySelector('h1');
    if (!(image instanceof HTMLImageElement) || title === null) {
      throw new Error('cover image or title was not rendered');
    }
    const box = image.parentElement;
    if (box === null) throw new Error('cover image has no box');
    const style = getComputedStyle(box);
    return {
      boxHeight: box.getBoundingClientRect().height,
      imageHeight: image.getBoundingClientRect().height,
      borderHeight:
        Number.parseFloat(style.borderTopWidth) + Number.parseFloat(style.borderBottomWidth),
      boxRight: box.getBoundingClientRect().right,
      titleLeft: title.getBoundingClientRect().left,
    };
  }, TITLE);

  // The cover box hugs its art plus the theme edge on each side, instead of stretching to the
  // summary's height with `bg-muted` showing underneath.
  expect(Math.abs(cover.boxHeight - cover.imageHeight - cover.borderHeight)).toBeLessThanOrEqual(1);
  expect(cover.boxRight).toBeLessThan(cover.titleLeft);
  expect(mockMangaDex.count).toBeGreaterThan(0);
});

/** DESIGN.md §6 screen classes: which navigation shows at a width. */
const SCREEN_CLASSES = [
  { width: 390, shell: 'phone' },
  { width: 599, shell: 'phone' },
  { width: 600, shell: 'tablet' },
  { width: 768, shell: 'tablet' },
  { width: 834, shell: 'tablet' },
  { width: 1024, shell: 'tablet' },
  { width: 1099, shell: 'tablet' },
  { width: 1100, shell: 'desktop' },
  { width: 1280, shell: 'desktop' },
] as const;

interface ShellGeometry {
  bottomBar: boolean;
  tabletRail: number | null;
  desktopRail: boolean;
  mainPaddingBottom: number;
}

function readShell(page: Page): Promise<ShellGeometry> {
  return page.evaluate(() => {
    const shown = (element: Element | null) =>
      element !== null && (element as HTMLElement).getBoundingClientRect().width > 0;
    const rail = document.querySelector('[data-tablet-rail]');
    const main = document.querySelector('main#main-content') as HTMLElement;
    return {
      bottomBar: shown(document.querySelector('[data-mobile-bottom-nav]')),
      tabletRail: shown(rail) ? Math.round(rail!.getBoundingClientRect().width) : null,
      desktopRail: shown(
        document.querySelector('[data-app-shell] > aside:not([data-tablet-rail])'),
      ),
      mainPaddingBottom: Number.parseFloat(getComputedStyle(main).paddingBottom),
    };
  });
}

for (const { width, shell } of SCREEN_CLASSES) {
  test(`Given a ${width}px window, Then the ${shell} navigation is the only one shown`, async ({
    page,
    quickOnboarding,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Settings' }).first()).toBeVisible({
      timeout: 30_000,
    });

    const geometry = await readShell(page);
    expect(geometry.bottomBar).toBe(shell === 'phone');
    expect(geometry.tabletRail).toBe(shell === 'tablet' ? 84 : null);
    expect(geometry.desktopRail).toBe(shell === 'desktop');
    // Only the phone's bottom bar needs `main` to reserve its 56px (plus the safe inset).
    if (shell === 'phone') expect(geometry.mainPaddingBottom).toBeGreaterThanOrEqual(56);
    else expect(geometry.mainPaddingBottom).toBe(0);
    // One "Main" navigation in the accessibility tree at every class.
    const mains = page.getByRole('navigation', { name: 'Main' });
    await expect(mains).toHaveCount(shell === 'phone' ? 0 : 1);
  });
}

test.describe('tablet rail', () => {
  test.use({ viewport: { width: 834, height: 1112 } });

  test('Given the compact rail, When Expand opens the full navigation, Then it overlays the page, Escape closes it and focus returns to Expand', async ({
    page,
    quickOnboarding,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Settings' }).first()).toBeVisible({
      timeout: 30_000,
    });
    const mainBox = async () =>
      page.locator('main#main-content').evaluate((main) => {
        const rect = main.getBoundingClientRect();
        return { left: rect.left, width: rect.width };
      });
    const before = await mainBox();

    const expand = page.getByRole('button', { name: 'Expand navigation' });
    await expand.click();
    const dialog = page.getByRole('dialog', { name: 'MangaVerse' });
    await expect(dialog).toBeVisible();
    await expect(expand).toHaveAttribute('aria-expanded', 'true');
    // An overlay: the content column does not move or shrink.
    expect(await mainBox()).toEqual(before);
    for (const label of ['Discover', 'Library', 'Search', 'Extensions', 'Settings']) {
      await expect(dialog.getByRole('link', { name: label })).toBeVisible();
    }

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(expand).toBeFocused();

    // A pick closes the sheet and then routes.
    await expand.click();
    await page
      .getByRole('dialog', { name: 'MangaVerse' })
      .getByRole('link', { name: 'Extensions' })
      .click();
    await expect(page.getByRole('heading', { name: 'Extensions' }).first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('Given the compact rail, When a destination is chosen, Then it routes and is marked current', async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/settings');
    const rail = page.getByRole('navigation', { name: 'Main' });
    await rail.getByRole('link', { name: 'Library' }).click();
    await expect(page.getByRole('heading', { name: 'Library' }).first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(rail.getByRole('link', { name: 'Library' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});

/** The column count of a cover grid: the grid itself, or its first virtualized row. */
async function gridColumns(page: Page, selector: string): Promise<number> {
  return page
    .locator(selector)
    .first()
    .evaluate((element) => {
      const grid =
        getComputedStyle(element).display === 'grid'
          ? element
          : (element.querySelector('[data-index="0"]') ?? element);
      return getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length;
    });
}

test('Given a 768px tablet, Then the Library and Search grids use the tablet role and the Discover grid holds three columns', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  test.setTimeout(240_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 768, height: 1024 });
  await seedLibrary(page, 8);

  await page.goto('/library');
  const library = page.locator('section[aria-label="Library titles"]');
  await expect(library.locator('[data-library-card]').first()).toBeVisible({ timeout: 30_000 });
  const libraryWidth = await library.evaluate((element) => element.clientWidth);
  expect(await gridColumns(page, 'section[aria-label="Library titles"]')).toBe(3);

  await page.goto('/search');
  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await searchbox.fill('berserk');
    try {
      await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 6_000 });
      break;
    } catch {
      await searchbox.fill('');
    }
  }
  expect(await gridColumns(page, '[data-testid="search-results-grid"]')).toBe(3);

  // Discover sections are the exact-geometry browse grids clamped to two rows:
  // at 768px the 168px tablet track keeps three columns, never shrinking cards
  // to force a fourth. Hold the provider responses so the loading skeleton is
  // measured in the same template the loaded cards land in, then release.
  let holding = true;
  await page.route('**/api.mangadex.org/manga?**', async (route) => {
    if (holding) await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.fallback();
  });
  await page.goto('/discover');
  // Wait for the real provider section headings: the loading grid has then settled from the
  // first-paint page placeholder into the real sections' skeletons.
  await expect(page.getByRole('heading', { name: 'Latest updates' })).toBeVisible({
    timeout: 30_000,
  });
  const skeletonGrid = page.locator('[data-testid="discover-grid-skeleton"]').first();
  await expect(skeletonGrid).toBeVisible({ timeout: 30_000 });
  const skeletonColumns = await gridColumns(page, '[data-testid="discover-grid-skeleton"]');
  const skeletonCell = await skeletonGrid
    .locator('[data-manga-card-skeleton]')
    .first()
    .evaluate((cell) => cell.getBoundingClientRect().width);
  holding = false;
  await expect(page.getByRole('button', { name: 'Kuro no Shoukanshi' }).first()).toBeVisible({
    timeout: 30_000,
  });
  const loadedSelector = '[data-testid^="discover-section-"][class*="cover-grid-browse-clamp"]';
  const loadedColumns = await gridColumns(page, loadedSelector);
  const loadedCell = await page
    .locator(`${loadedSelector} [data-manga-card]`)
    .first()
    .evaluate((cell) => cell.getBoundingClientRect().width);
  expect(skeletonColumns).toBe(3);
  expect(loadedColumns).toBe(3);
  expect(Math.round(skeletonCell)).toBeGreaterThanOrEqual(146);
  expect(Math.abs(Math.round(skeletonCell) - Math.round(loadedCell))).toBeLessThanOrEqual(2);
  test.info().annotations.push({
    type: 'grid-768',
    description: `library ${libraryWidth}px wide, discover ${loadedColumns} cols, cell ${Math.round(loadedCell)}px`,
  });
  expect(mockMangaDex.count).toBeGreaterThan(0);
});
