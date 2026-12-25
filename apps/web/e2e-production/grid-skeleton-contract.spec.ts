import { expect, type Page } from '@playwright/test';

import { forgetSavedResults, seedLibrary, test } from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

/**
 * W2.2 acceptance, live: the loaded Library and Search grids must land in the columns the
 * JS role math (`getWallGridColumnCount`, `getCoverGridColumnCount`) gives them, at every screen class, while Discover's
 * one-row horizontal rails use the same 148px cover slot in their loading skeleton and loaded
 * cards; 834px keeps three grid columns on Search per the owner's decision.
 */

interface GridGeometry {
  readonly columns: number;
  readonly width: number;
  readonly visibleCells: number;
  readonly viewportWidth: number;
}

/** The shared browse-role formula, mirrored from `getCoverGridColumnCount('browse', …)`. */
function expectedColumns(width: number, viewportWidth: number): number {
  const phone = viewportWidth < 600;
  const gap = phone ? 8 : 16;
  return Math.max(
    1,
    Math.min(phone ? 8 : 12, Math.floor((width + gap) / ((phone ? 140 : 168) + gap))),
  );
}

/** The library's denser wall, mirrored from `getWallGridColumnCount`. */
function wallColumns(width: number, viewportWidth: number): number {
  if (viewportWidth < 600) return 3;
  const most = width >= 2000 ? 14 : width >= 1400 ? 10 : 8;
  return Math.max(1, Math.min(most, Math.floor((width + 12) / 132)));
}

async function liveGridGeometry(page: Page, selector: string): Promise<GridGeometry> {
  return page
    .locator(selector)
    .first()
    .evaluate((element) => {
      // Virtualized Library/Search put the real grid on their first row; Discover's grid is
      // the element itself.
      const grid =
        getComputedStyle(element).display === 'grid'
          ? element
          : (element.querySelector('[data-index="0"]') ??
            element.querySelector('.cover-grid-browse') ??
            element);
      const cells = Array.from(grid.children).filter(
        (cell) =>
          getComputedStyle(cell).display !== 'none' && cell.getBoundingClientRect().width > 0,
      );
      return {
        columns: getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length,
        width: element.clientWidth,
        visibleCells: cells.length,
        viewportWidth: window.innerWidth,
      };
    });
}

async function cellWidth(page: Page, selector: string): Promise<number> {
  return page
    .locator(selector)
    .first()
    .evaluate((cell) => Math.round(cell.getBoundingClientRect().width));
}

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 834, height: 1112 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
] as const;

/** A rail at every width; other sections have their own shapes. */
const TRENDING = 'section[aria-labelledby="discover-section-trending"]';

test('Given each screen class, Then the loaded browse grids share the JS columns and the Discover skeleton matches its cards', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  test.setTimeout(600_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });

  // Hold the provider calls open or released per measurement: the newest route
  // handler runs first, waits on the gate, then falls through to the fixture.
  let releaseCalls: () => void = () => {};
  let callsGate = Promise.resolve();
  await routeMangaDex(page, 'all', async (route) => {
    await callsGate;
    await route.fallback();
  });

  await page.setViewportSize({ width: VIEWPORTS[0].width, height: VIEWPORTS[0].height });
  await seedLibrary(page, 12);

  const measurements: string[] = [];
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });

    // Final Library grid (JS inline template on the virtualized first row).
    await page.goto('/library');
    const library = page.locator('section[aria-label="Library titles"]');
    await expect(library.locator('[data-library-card]').first()).toBeVisible({ timeout: 30_000 });
    const libraryGeometry = await liveGridGeometry(page, 'section[aria-label="Library titles"]');

    // Final Search grid for the same viewport.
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
    await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 30_000 });
    const searchGeometry = await liveGridGeometry(page, '[data-testid="search-results-grid"]');

    // Discover: hold the section previews so the loading rail stays up, then
    // release and compare the skeleton card width with the loaded card width.
    callsGate = new Promise<void>((resolve) => {
      releaseCalls = resolve;
    });
    // Titles saved at the previous size would paint instead of the skeleton.
    await forgetSavedResults(page);
    await page.goto('/discover');
    await expect(page.locator('#discover-section-latest:visible')).toBeVisible({
      timeout: 30_000,
    });
    const skeletonRail = page.locator(`${TRENDING} [data-testid="discover-grid-skeleton"]`);
    await expect(skeletonRail).toBeVisible({ timeout: 30_000 });
    await expect(skeletonRail.locator('[data-rail-viewport]')).toHaveClass(/overflow-x-auto/);
    await page.waitForTimeout(250);
    const skeletonCellWidth = await cellWidth(
      page,
      `${TRENDING} [data-testid="discover-grid-skeleton"] [data-manga-card-skeleton]`,
    );
    releaseCalls();
    callsGate = Promise.resolve();
    const loadedSelector = `${TRENDING} [data-discover-section-rail]`;
    await expect(page.locator(`${loadedSelector} [data-manga-card]`).first()).toBeVisible({
      timeout: 30_000,
    });
    const loadedCellWidth = await cellWidth(page, `${loadedSelector} [data-manga-card]`);

    for (const [role, geometry] of [
      ['library', libraryGeometry],
      ['search', searchGeometry],
    ] as const) {
      expect(
        geometry.columns,
        `${role} columns at ${geometry.width}px on ${geometry.viewportWidth}px viewport`,
      ).toBe(
        role === 'library'
          ? wallColumns(geometry.width, geometry.viewportWidth)
          : expectedColumns(geometry.width, geometry.viewportWidth),
      );
    }
    expect(searchGeometry.width).toBeLessThanOrEqual(libraryGeometry.width);

    // Discover rail: one horizontal row whose skeleton card width matches the loaded card.
    expect(
      Math.abs(skeletonCellWidth - loadedCellWidth),
      `discover rail skeleton cell ${skeletonCellWidth}px vs loaded ${loadedCellWidth}px at ${viewport.width}px`,
    ).toBeLessThanOrEqual(2);

    measurements.push(
      `viewport ${viewport.width}px: library ${libraryGeometry.columns} cols @ ${libraryGeometry.width}px, ` +
        `search ${searchGeometry.columns} cols @ ${searchGeometry.width}px, ` +
        `discover rail cell ${skeletonCellWidth}px vs loaded ${loadedCellWidth}px`,
    );
  }

  test.info().annotations.push({
    type: 'grid-skeleton-contract',
    description: measurements.join(' | '),
  });
  expect(mockMangaDex.count).toBeGreaterThan(0);
});
