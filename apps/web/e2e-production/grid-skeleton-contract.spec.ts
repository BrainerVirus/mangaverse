import { expect, type Page } from '@playwright/test';

import { seedLibrary, test } from './helpers.js';

/**
 * W2.2 acceptance, live: the loaded Library/Search browse grids and the Discover section grids
 * must land in the columns the JS role math (`getCoverGridColumnCount`) gives them, at every
 * screen class. Discover's skeletons use the same auto-fill tracks, so the loading placeholder
 * cells and the loaded cards have the same width; 834px keeps three columns per the owner's
 * decision (never shrink cards to force a fourth).
 */

interface GridGeometry {
  readonly columns: number;
  readonly width: number;
  readonly visibleCells: number;
  readonly viewportWidth: number;
}

/** The shared browse-role formula, mirrored from `getCoverGridColumnCount('browse', …)`. */
function expectedColumns(width: number, viewportWidth: number): number {
  const minCoverWidth = viewportWidth >= 600 ? 168 : 148;
  return Math.max(1, Math.min(8, Math.floor((width + 16) / (minCoverWidth + 16))));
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
  { width: 390, height: 844, discoverColumns: 2 },
  { width: 834, height: 1112, discoverColumns: 3 },
  { width: 1024, height: 768, discoverColumns: 4 },
  { width: 1280, height: 800, discoverColumns: 5 },
] as const;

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
  await page.route('**/api.mangadex.org/**', async (route) => {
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

    // Discover: hold the section previews so the loading grid stays up, then
    // release and compare the skeleton cell width and columns with the loaded grid.
    callsGate = new Promise<void>((resolve) => {
      releaseCalls = resolve;
    });
    await page.goto('/discover');
    await expect(page.getByRole('heading', { name: 'Latest updates' })).toBeVisible({
      timeout: 30_000,
    });
    const skeletonGrid = page.locator('[data-testid="discover-grid-skeleton"]').first();
    await expect(skeletonGrid).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(250);
    const skeletonGeometry = await liveGridGeometry(page, '[data-testid="discover-grid-skeleton"]');
    const skeletonCellWidth = await cellWidth(
      page,
      '[data-testid="discover-grid-skeleton"] [data-manga-card-skeleton]',
    );
    releaseCalls();
    callsGate = Promise.resolve();
    const loadedSelector = '[data-testid^="discover-section-"][class*="cover-grid-browse-clamp"]';
    await expect(page.locator(`${loadedSelector} [data-manga-card]`).first()).toBeVisible({
      timeout: 30_000,
    });
    const loadedGeometry = await liveGridGeometry(page, loadedSelector);
    const loadedCellWidth = await cellWidth(page, `${loadedSelector} [data-manga-card]`);

    for (const [role, geometry] of [
      ['library', libraryGeometry],
      ['search', searchGeometry],
    ] as const) {
      expect(
        geometry.columns,
        `${role} columns at ${geometry.width}px on ${geometry.viewportWidth}px viewport`,
      ).toBe(expectedColumns(geometry.width, geometry.viewportWidth));
    }
    expect(searchGeometry.width).toBeLessThanOrEqual(libraryGeometry.width);

    // Discover exact-geometry grid: two rows of cells in the skeleton, the real
    // browse tracks on the loaded grid, and identical cell widths.
    expect(skeletonGeometry.columns, `discover skeleton columns at ${viewport.width}px`).toBe(
      viewport.discoverColumns,
    );
    expect(skeletonGeometry.visibleCells).toBe(viewport.discoverColumns * 2);
    expect(loadedGeometry.columns).toBe(viewport.discoverColumns);
    expect(
      Math.abs(skeletonCellWidth - loadedCellWidth),
      `discover skeleton cell ${skeletonCellWidth}px vs loaded ${loadedCellWidth}px at ${viewport.width}px`,
    ).toBeLessThanOrEqual(2);

    measurements.push(
      `viewport ${viewport.width}px: library ${libraryGeometry.columns} cols @ ${libraryGeometry.width}px, ` +
        `search ${searchGeometry.columns} cols @ ${searchGeometry.width}px, ` +
        `discover ${skeletonGeometry.columns} cols, cell ${skeletonCellWidth}px vs loaded ${loadedCellWidth}px`,
    );
  }

  test.info().annotations.push({
    type: 'grid-skeleton-contract',
    description: measurements.join(' | '),
  });
  expect(mockMangaDex.count).toBeGreaterThan(0);
});
