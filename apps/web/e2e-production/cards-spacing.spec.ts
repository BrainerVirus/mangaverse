import { expect, type Page, type TestInfo } from '@playwright/test';

import { test } from './helpers.js';

/**
 * Cards are content, not layout (DESIGN.md §7.3): on a 390px phone the settings hub,
 * its subpages and the Advanced hub must read as one surface per grouping — divided
 * rows with a tight rhythm — not as a stack of padded cards. The sweep holds every
 * route to that geometry and captures the same frames for before/after comparison.
 */
test.describe.configure({ timeout: 180_000 });
test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  serviceWorkers: 'block',
  // Geometry only: no entrance animation may be mid-flight when a gap is measured.
  reducedMotion: 'reduce',
  actionTimeout: 15_000,
  trace: 'off',
});

const THEMES = ['light', 'dark'] as const;

/**
 * Each surface's settled marker: the settings pages paint their page header while the
 * sections are still skeletons, so the first section heading is the "loaded" signal.
 */
const SURFACES = [
  { path: '/settings', region: 'Settings', ready: 'General' },
  { path: '/settings/app', region: 'App settings', ready: 'Appearance' },
  { path: '/settings/reader', region: 'Reader settings', ready: 'Reading' },
] as const;

/** The Advanced hub is rows, not headings: three tool links is its loaded signal. */
async function waitForAdvancedHub(page: Page): Promise<void> {
  await expect(
    page.getByRole('region', { name: 'Advanced', exact: true }).getByRole('link'),
  ).toHaveCount(3, { timeout: 30_000 });
}

/** The app theme is a stored preference, not the media query alone: flip the switch. */
async function setTheme(page: Page, theme: (typeof THEMES)[number]): Promise<void> {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.goto('/theme');
  const toggle = page
    .getByRole('radiogroup', { name: 'Color mode' })
    .getByRole('radio', { name: 'Dark', exact: true });
  const isDark = (await toggle.getAttribute('aria-checked')) === 'true';
  if (isDark !== (theme === 'dark')) await toggle.click();
  await expect(page.locator('html')).toHaveClass(
    theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b).*$/,
  );
}

/**
 * The card surface is `rounded-box bg-card` (ui/card.tsx); a card inside a card is the
 * second box the design forbids. `closest` starts at the parent so the card never
 * matches itself.
 */
async function cardReport(page: Page) {
  return page.evaluate(() => {
    const main = document.querySelector('main#main-content') ?? document.body;
    const cards = Array.from(main.querySelectorAll('div.rounded-box.bg-card'));
    const nested = cards.filter((card) => {
      const parent = card.parentElement;
      return parent !== null && parent.closest('div.rounded-box.bg-card') !== null;
    });
    return {
      cards: cards.length,
      nested: nested.length,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
}

/** Vertical gaps between the page's stacked children, in CSS px, rounded. */
async function stackGaps(page: Page, region: string) {
  return page.evaluate((name) => {
    const section = document.querySelector(`[aria-label="${name}"]`);
    if (section === null) return [];
    const children = Array.from(section.children).filter(
      (child) => child.getBoundingClientRect().height > 0,
    );
    const gaps: number[] = [];
    for (let index = 1; index < children.length; index += 1) {
      const previous = children[index - 1]!.getBoundingClientRect();
      const current = children[index]!.getBoundingClientRect();
      gaps.push(Math.round(current.top - previous.bottom));
    }
    return gaps;
  }, region);
}

async function capture(page: Page, info: TestInfo, theme: string, slug: string) {
  await page.waitForTimeout(350);
  await page.screenshot({ path: info.outputPath(`cards-spacing-${theme}-${slug}.png`) });
}

for (const theme of THEMES) {
  test(`Given ${theme} on a phone, Then no settings surface stacks a card inside a card`, async ({
    page,
    quickOnboarding,
  }, info) => {
    await setTheme(page, theme);

    for (const surface of SURFACES) {
      await test.step(surface.path, async () => {
        await page.goto(surface.path);
        await expect(
          page.getByRole('heading', { name: surface.ready, level: 2 }).first(),
        ).toBeVisible({ timeout: 30_000 });
        const report = await cardReport(page);
        expect(report.nested, `${surface.path} nests a card inside a card`).toBe(0);
        expect(report.overflow, `${surface.path} overflows horizontally`).toBeLessThanOrEqual(1);
        await capture(page, info, theme, surface.path.replaceAll('/', '-').replace(/^-/, ''));
      });
    }

    // The Advanced hub and the library are the two remaining surfaces of the sweep.
    await page.goto('/advanced');
    await waitForAdvancedHub(page);
    const advanced = await cardReport(page);
    expect(advanced.nested, 'the Advanced hub nests a card inside a card').toBe(0);
    expect(advanced.overflow, 'the Advanced hub overflows horizontally').toBeLessThanOrEqual(1);
    await capture(page, info, theme, 'advanced');

    // Library is the cover grid; it must stay overflow-free while the settings sweep runs.
    await page.goto('/library');
    await expect(page.getByRole('button', { name: 'Go to Discover' })).toBeVisible({
      timeout: 60_000,
    });
    const library = await cardReport(page);
    expect(library.nested, 'the library nests a card inside a card').toBe(0);
    expect(library.overflow, 'the library overflows horizontally').toBeLessThanOrEqual(1);
    await capture(page, info, theme, 'library');
  });
}

test('Given the Advanced hub on a phone, Then its tools are one plain list, not a card each', async ({
  page,
  quickOnboarding,
}) => {
  await setTheme(page, 'light');
  await page.goto('/advanced');
  const hub = page.getByRole('region', { name: 'Advanced', exact: true });
  await expect(page.getByRole('heading', { name: 'Advanced', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await waitForAdvancedHub(page);

  // The rows lie on the page itself: no card around the list and no box per row.
  const report = await cardReport(page);
  expect(report.cards, 'the Advanced hub draws a card').toBe(0);

  const rows = hub.locator('ul > li > a');
  await expect(rows).toHaveCount(3);

  // Every tool stays a 44px touch target, and the list stays compact: the old card stack
  // was taller than 3 x 100px before any content.
  const boxes = await rows.evaluateAll((links) =>
    links.map((link) => link.getBoundingClientRect().height),
  );
  for (const height of boxes) expect(height, 'tool row height').toBeGreaterThanOrEqual(44);
  const list = await hub
    .locator('ul')
    .evaluate((element) => element.getBoundingClientRect().height);
  expect(list, 'the tools list is a card stack again').toBeLessThanOrEqual(300);
});

test('Given the settings hubs, Then sections keep one tight rhythm instead of padded bands', async ({
  page,
  quickOnboarding,
}) => {
  await setTheme(page, 'light');

  // The hub on a phone: every section starts the same 32px after the one before it; with no cards,
  // that space alone separates them. (A wide page puts them on surfaces in two columns.)
  const room = page.viewportSize()!;
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  const hubGaps = await page
    .getByRole('navigation', { name: 'Settings sections' })
    .locator('section')
    .evaluateAll((sections) =>
      sections
        .slice(1)
        .map((section, index) =>
          Math.round(
            section.getBoundingClientRect().top - sections[index]!.getBoundingClientRect().bottom,
          ),
        ),
    );
  expect(hubGaps).toEqual([32, 32]);
  await page.setViewportSize(room);

  // The Advanced hub is one list, a step under its heading.
  await page.goto('/advanced');
  await waitForAdvancedHub(page);
  const advancedGaps = await stackGaps(page, 'Advanced');
  expect(advancedGaps.length).toBeGreaterThan(0);
  expect(
    Math.max(...advancedGaps),
    `/advanced keeps a padded band: ${advancedGaps.join(', ')}`,
  ).toBeLessThanOrEqual(16);

  // Subpages keep the hub's 32px between groups.
  for (const [path, region, ready] of [
    ['/settings/app', 'App settings', 'Appearance'],
    ['/settings/reader', 'Reader settings', 'Reading'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: ready, level: 2 }).first()).toBeVisible({
      timeout: 30_000,
    });
    const gaps = await stackGaps(page, region);
    expect(gaps.length, `${path} has no stacked sections`).toBeGreaterThan(0);
    expect(
      Math.max(...gaps),
      `${path} keeps a padded band: ${gaps.join(', ')}`,
    ).toBeLessThanOrEqual(32);
  }
});

test('Given App settings on a phone, Then its groups are plain rows on the page, with no surface, border or hairline', async ({
  page,
  quickOnboarding,
}) => {
  await setTheme(page, 'light');
  await page.goto('/settings/app');
  const pageRegion = page.getByRole('region', { name: 'App settings', exact: true });
  await expect(page.getByRole('heading', { name: 'Appearance', level: 2 })).toBeVisible({
    timeout: 30_000,
  });

  for (const title of ['Appearance', 'Content']) {
    const group = pageRegion
      .locator('[data-settings-section]')
      .filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    await expect(group).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(group).toHaveCSS('border-top-width', '0px');
    await expect(group).toHaveCSS('box-shadow', 'none');
    const list = group.locator('ul');
    await expect(list, `${title} is not one list`).toHaveCount(1);
    const row = list.locator(':scope > li').last();
    await expect(row).toHaveCSS('border-bottom-width', '0px');
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // The rows sit flush: their own height is the target, with no padded band between them.
    const gaps = await list.evaluate((element) => {
      const rows = Array.from(element.children).map((row) => row.getBoundingClientRect());
      return rows.slice(1).map((row, index) => Math.round(row.top - rows[index]!.bottom));
    });
    expect(gaps.length, `${title} has one row`).toBeGreaterThan(0);
    expect(
      gaps.every((gap) => gap <= 0),
      `${title} rows are separated by padding`,
    ).toBe(true);
  }
});
