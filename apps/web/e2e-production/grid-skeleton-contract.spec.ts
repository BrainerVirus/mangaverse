import { expect, type Page } from '@playwright/test';

import { seedLibrary, test } from './helpers.js';

/**
 * W2.2 acceptance, live: the CSS browse skeleton must land in exactly the columns the JS
 * role math (`getCoverGridColumnCount`) gives the loaded Library/Search grids, at every
 * screen class. The Discover row skeleton is held open by gating the MangaDex route, so
 * both numbers are computed-style measurements of the real app — skeleton vs final,
 * never CSS vs CSS.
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

async function liveGridGeometry(page: Page, sectionSelector: string): Promise<GridGeometry> {
  return page
    .locator(sectionSelector)
    .first()
    .evaluate((section) => {
      const row = section.querySelector<HTMLElement>('[data-index="0"]') ?? section;
      const cells = Array.from(row.children).filter(
        (cell) =>
          getComputedStyle(cell).display !== 'none' && cell.getBoundingClientRect().width > 0,
      );
      return {
        columns: getComputedStyle(row).gridTemplateColumns.split(' ').filter(Boolean).length,
        width: section.clientWidth,
        visibleCells: cells.length,
        viewportWidth: window.innerWidth,
      };
    });
}

async function skeletonGeometry(page: Page): Promise<GridGeometry> {
  return page
    .locator('.cover-grid-browse-row')
    .first()
    .evaluate((grid) => {
      const cells = Array.from(grid.children).filter(
        (cell) =>
          getComputedStyle(cell).display !== 'none' && cell.getBoundingClientRect().width > 0,
      );
      return {
        columns: getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length,
        width: grid.clientWidth,
        visibleCells: cells.length,
        viewportWidth: window.innerWidth,
      };
    });
}

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
] as const;

test('Given each screen class, Then the browse skeleton and the loaded grids share the JS columns', async ({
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

    // Skeleton: hold the Discover queries pending so the browse row placeholder stays up.
    callsGate = new Promise<void>((resolve) => {
      releaseCalls = resolve;
    });
    await page.goto('/discover');
    const skeleton = page.locator('.cover-grid-browse-row').first();
    await expect(skeleton).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(300);
    const skeletonResult = await skeletonGeometry(page);
    releaseCalls();
    callsGate = Promise.resolve();
    await expect(
      page.locator('[data-testid^="discover-section-"].cover-grid-browse').first(),
    ).toBeVisible({
      timeout: 30_000,
    });

    // The widths are the content column each grid actually measured; the formula
    // must reproduce every grid at its own width, and all three must agree.
    for (const [role, geometry] of [
      ['library', libraryGeometry],
      ['search', searchGeometry],
      ['skeleton', skeletonResult],
    ] as const) {
      expect(
        geometry.columns,
        `${role} columns at ${geometry.width}px container / ${geometry.viewportWidth}px viewport`,
      ).toBe(expectedColumns(geometry.width, geometry.viewportWidth));
    }
    expect(skeletonResult.columns).toBe(libraryGeometry.columns);
    expect(searchGeometry.columns).toBe(libraryGeometry.columns);
    // The row placeholder shows exactly one row at the shared column count.
    expect(skeletonResult.visibleCells).toBe(skeletonResult.columns);

    measurements.push(
      `viewport ${viewport.width}px: library ${libraryGeometry.columns} cols @ ${libraryGeometry.width}px, ` +
        `search ${searchGeometry.columns} cols @ ${searchGeometry.width}px, ` +
        `skeleton ${skeletonResult.columns} cols @ ${skeletonResult.width}px (${skeletonResult.visibleCells} cells)`,
    );
  }

  test.info().annotations.push({
    type: 'grid-skeleton-contract',
    description: measurements.join(' | '),
  });
  expect(mockMangaDex.count).toBeGreaterThan(0);
});
