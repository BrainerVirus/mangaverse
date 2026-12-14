import { expect, type Page } from '@playwright/test';

import { seedLibrary, test } from './helpers.js';

/**
 * W2.2 acceptance, live: the loaded Library/Search browse grids must land in exactly the
 * columns the JS role math (`getCoverGridColumnCount`) gives them, at every screen class.
 * Discover is no longer a browse grid (W3.4): its sections are cover-md rails, so its
 * contract is slot parity instead — the rail skeleton placeholders held open by gating
 * the MangaDex route must take the same slots the loaded card faces land in. Both numbers
 * are measurements of the real app — skeleton vs final, never CSS vs CSS.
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

interface RailSlotGeometry {
  readonly width: number;
  readonly height: number;
  /** |second item top − first item top|, or −1 when the rail holds a single item. */
  readonly secondTopDelta: number;
  /** Items in the first item's rail sharing its top, out of `railItems` total. */
  readonly sameLineItems: number;
  readonly railItems: number;
}

/**
 * One Discover rail slot: the first matching `rail-item`'s box plus how its rail-mates
 * line up beside it. Mirrors the Discover half of shell-layout's tablet test.
 */
async function railSlotGeometry(page: Page, selector: string): Promise<RailSlotGeometry> {
  return page
    .locator(selector)
    .first()
    .evaluate((item) => {
      const box = item.getBoundingClientRect();
      const siblings = item.parentElement ? Array.from(item.parentElement.children) : [item];
      const sameLineItems = siblings.filter((sibling) => {
        const rect = sibling.getBoundingClientRect();
        return rect.width > 0 && Math.abs(rect.top - box.top) <= 1;
      }).length;
      const secondTop = item.nextElementSibling?.getBoundingClientRect().top;
      return {
        width: box.width,
        height: box.height,
        secondTopDelta: secondTop === undefined ? -1 : Math.abs(secondTop - box.top),
        sameLineItems,
        railItems: siblings.length,
      };
    });
}

const DISCOVER_RAIL_ITEM = 'section[aria-labelledby^="discover-section-"] [data-slot="rail-item"]';

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
] as const;

test('Given each screen class, Then the loaded browse grids share the JS columns and the Discover rail skeleton matches its cards', async ({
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

    // Discover skeleton: hold the provider calls open so the section rail
    // placeholders stay up, then release and measure the loaded cards in the
    // same slots. The loaded marker is the card face itself, so the second
    // measurement cannot accidentally re-measure a skeleton slot.
    callsGate = new Promise<void>((resolve) => {
      releaseCalls = resolve;
    });
    await page.goto('/discover');
    const skeletonItems = page.locator(DISCOVER_RAIL_ITEM);
    await expect(skeletonItems.first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(300);
    const skeletonRail = await railSlotGeometry(page, DISCOVER_RAIL_ITEM);
    releaseCalls();
    callsGate = Promise.resolve();
    await expect(
      page.locator('[data-testid^="discover-section-"] [data-manga-card]').first(),
    ).toBeVisible({ timeout: 30_000 });
    const loadedRail = await railSlotGeometry(page, `${DISCOVER_RAIL_ITEM}:has([data-manga-card])`);

    // The widths are the content column each grid actually measured; the formula
    // must reproduce both browse grids at their own width, and they must agree.
    for (const [role, geometry] of [
      ['library', libraryGeometry],
      ['search', searchGeometry],
    ] as const) {
      expect(
        geometry.columns,
        `${role} columns at ${geometry.width}px container / ${geometry.viewportWidth}px viewport`,
      ).toBe(expectedColumns(geometry.width, geometry.viewportWidth));
    }
    // W3.5: on a wide page the Search results share the content column with the 264px
    // filter column, so their container (and column count) is legitimately narrower than
    // the Library grid's at the same viewport. The per-role formula assertion above still
    // pins Search to the browse math at its own measured width.
    expect(searchGeometry.width).toBeLessThanOrEqual(libraryGeometry.width);

    // Discover rail parity (the W3.4 equivalent of the old browse-row check):
    // cover-md slots are w-37 = 148px at every width. The skeleton placeholders
    // sit on one horizontal line in those slots, and the loaded card faces land
    // in slots of the same width, taller than wide (3:4 cover plus meta).
    const skeletonWidth = Math.round(skeletonRail.width);
    const loadedWidth = Math.round(loadedRail.width);
    expect(
      skeletonWidth,
      `discover skeleton slot width at ${viewport.width}px viewport`,
    ).toBeGreaterThanOrEqual(146);
    expect(skeletonWidth).toBeLessThanOrEqual(150);
    expect(
      loadedWidth,
      `discover loaded slot width at ${viewport.width}px viewport`,
    ).toBeGreaterThanOrEqual(146);
    expect(loadedWidth).toBeLessThanOrEqual(150);
    expect(
      Math.abs(skeletonWidth - loadedWidth),
      `discover skeleton/loaded slot parity at ${viewport.width}px viewport`,
    ).toBeLessThanOrEqual(2);
    expect(
      loadedRail.height,
      `discover loaded card height at ${viewport.width}px viewport`,
    ).toBeGreaterThan(loadedRail.width);
    expect(skeletonRail.railItems).toBeGreaterThanOrEqual(2);
    expect(skeletonRail.secondTopDelta).toBeGreaterThanOrEqual(0);
    expect(
      skeletonRail.secondTopDelta,
      `discover skeleton second item same line at ${viewport.width}px viewport`,
    ).toBeLessThanOrEqual(1);
    expect(
      skeletonRail.sameLineItems,
      `discover skeleton items all on one line at ${viewport.width}px viewport`,
    ).toBe(skeletonRail.railItems);

    measurements.push(
      `viewport ${viewport.width}px: library ${libraryGeometry.columns} cols @ ${libraryGeometry.width}px, ` +
        `search ${searchGeometry.columns} cols @ ${searchGeometry.width}px, ` +
        `discover rail skeleton ${skeletonWidth}px vs loaded ${loadedWidth}px (height ${Math.round(loadedRail.height)}px, ` +
        `${skeletonRail.sameLineItems}/${skeletonRail.railItems} skeleton items on one line)`,
    );
  }

  test.info().annotations.push({
    type: 'grid-skeleton-contract',
    description: measurements.join(' | '),
  });
  expect(mockMangaDex.count).toBeGreaterThan(0);
});
