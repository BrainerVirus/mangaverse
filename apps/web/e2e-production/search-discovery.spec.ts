import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { fixturesDir, reloadDurable, test, waitForPingQuiet } from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

test.describe.configure({ timeout: 120_000 });

/** Opens MangaDex's provider settings via the store, without a reload. */
async function openMangaDexSettings(page: Page): Promise<void> {
  if ((await page.getByRole('link', { name: 'Store' }).count()) === 0) {
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
  }
  await page.getByRole('link', { name: 'Store' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Store', exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole('link', { name: /^MangaDex/ }).click();
  const details = page.getByTestId('source-details');
  await expect(details).toBeVisible({ timeout: 20_000 });
  await details.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('region', { name: 'Provider details' })).toBeVisible({
    timeout: 20_000,
  });
}

/** Returns to Search through the sidebar or the mobile bottom bar, without a reload. */
async function openSearch(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Search' }).first().click();
  await expect(page.getByRole('searchbox', { name: 'Search manga' })).toBeVisible({
    timeout: 30_000,
  });
}

const SEARCH_FIXTURE = readFileSync(`${fixturesDir}/search.json`, 'utf8');
const VIEWPORTS = [
  { label: '390', width: 390, height: 844 },
  { label: '1440', width: 1440, height: 900 },
] as const;

/**
 * Providers sit in the inline filter column on a wide page and behind the Filters button
 * (bottom sheet) on a phone (W3.5). Either way they are one tap away and labelled the same.
 */
async function expectProvidersReachable(page: Page, viewportLabel: string): Promise<void> {
  const allProviders = page.getByRole('button', { name: 'All providers' });
  const mangaDex = page.getByRole('button', { name: 'MangaDex' });
  if (viewportLabel === '390') {
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await expect(allProviders).toBeVisible();
    await expect(mangaDex).toBeVisible();
    await page.getByRole('button', { name: /Show \d+ results?/ }).click();
    await expect(allProviders).toBeHidden();
  } else {
    await expect(allProviders).toBeVisible();
    await expect(mangaDex).toBeVisible();
  }
}

/**
 * The language filter is a combobox (W3.5): the field shows the language's name, the code
 * is what the URL and saved searches carry. Typing the name and pressing Enter commits it.
 */
async function setLanguageEnglish(page: Page, viewportLabel: string): Promise<void> {
  if (viewportLabel === '390') {
    await page.getByRole('button', { name: /Filters/ }).click();
    // The rest of the filters live in the sheet with the providers on a phone.
    await expect(page.getByLabel('Sort results')).toBeVisible();
  }
  const language = page.getByRole('combobox', { name: 'Language', exact: true });
  await language.click();
  await language.fill('English');
  await language.press('Enter');
  await expect(language).toHaveValue('English');
  await expect.poll(() => new URL(page.url()).searchParams.get('language')).toBe('en');
  if (viewportLabel === '390') {
    await page.getByRole('button', { name: /Show \d+ results?/ }).click();
  }
}

/** The restored language, read where it lives: inline on wide pages, in the sheet on phones. */
async function expectLanguageEnglish(page: Page, viewportLabel: string): Promise<void> {
  if (viewportLabel === '390') {
    await page.getByRole('button', { name: /Filters/ }).click();
  }
  await expect(page.getByRole('combobox', { name: 'Language', exact: true })).toHaveValue(
    'English',
  );
  if (viewportLabel === '390') {
    await page.getByRole('button', { name: /Show \d+ results?/ }).click();
  }
}

for (const viewport of VIEWPORTS) {
  test(`Given a saved search at ${viewport.label}px, When saved, applied and deleted, Then each state persists across reloads`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/search');

    const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
    await expect(searchbox).toBeVisible({ timeout: 30_000 });
    await expectProvidersReachable(page, viewport.label);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await searchbox.fill('berserk');
      try {
        await expect(
          page
            .locator('[data-manga-card]')
            .filter({ hasText: 'Kuro no Shoukanshi' })
            .first()
            .locator('button')
            .first(),
        ).toBeVisible({
          timeout: 6_000,
        });
        break;
      } catch {
        await searchbox.fill('');
      }
    }

    // Provider attribution stays on the card; the non-provider filters appear only with a
    // query (in the sheet on a phone — asserted inside setLanguageEnglish).
    await expect(page.getByText('mangadex').first()).toBeVisible();
    if (viewport.label !== '390') {
      await expect(page.getByLabel('Sort results')).toBeVisible();
    }

    await setLanguageEnglish(page, viewport.label);
    await page.getByRole('button', { name: 'Save search' }).click();
    // Named: the closed filter sheet's dialog stays mounted (inert) beside this one.
    const dialog = page.getByRole('dialog', { name: 'Save this search' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Saved search name').fill('Berserk in English');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Berserk in English', exact: true }),
    ).toBeVisible();

    // Saving is durable, not session state.
    await waitForPingQuiet(page);
    await reloadDurable(page);
    await expect(page.getByRole('button', { name: 'Berserk in English', exact: true })).toBeVisible(
      {
        timeout: 30_000,
      },
    );

    // The URL restores the query and filters across reload. The combobox displays the
    // language's name; the code it carries is still `en` in the URL.
    await expect(page.getByRole('searchbox', { name: 'Search manga' })).toHaveValue('berserk');
    await expectLanguageEnglish(page, viewport.label);
    expect(new URL(page.url()).searchParams.get('language')).toBe('en');

    // Applying a saved search must actually restore it, not coincide with state.
    await page.getByRole('searchbox', { name: 'Search manga' }).fill('');
    await expect(page.getByRole('searchbox', { name: 'Search manga' })).toHaveValue('');
    await page.getByRole('button', { name: 'Berserk in English', exact: true }).click();
    await expect(page.getByRole('searchbox', { name: 'Search manga' })).toHaveValue('berserk');
    await expectLanguageEnglish(page, viewport.label);

    await page.getByRole('button', { name: 'Delete saved search Berserk in English' }).click();
    await expect(page.getByRole('button', { name: 'Berserk in English', exact: true })).toHaveCount(
      0,
    );

    // Deleting is durable too.
    await waitForPingQuiet(page);
    await reloadDurable(page);
    await expect(page.getByRole('button', { name: 'Berserk in English', exact: true })).toHaveCount(
      0,
      {
        timeout: 30_000,
      },
    );
  });

  test(`Given one failing provider at ${viewport.label}px, When the search refuses, Then a signed-in Retry recovers`, async ({
    page,
    quickOnboarding,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    let searchCalls = 0;
    let recovering = false;
    // Registered after the shared fixture route, so it wins for the search call.
    await routeMangaDex(page, 'manga', async (route) => {
      searchCalls += 1;
      if (!recovering) {
        await route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: SEARCH_FIXTURE,
      });
    });

    // The shared fixture signs in through the account gate, so the retryable
    // failure row is the genuine signed-in surface.
    await page.goto('/search');
    const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
    await expect(searchbox).toBeVisible({ timeout: 30_000 });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await searchbox.fill('berserk');
      try {
        await expect(page.getByText('Provider search unavailable')).toBeVisible({
          timeout: 6_000,
        });
        break;
      } catch {
        await searchbox.fill('');
      }
    }

    // The provider retries on its own (one automatic retry) before settling as failed.
    await expect(page.getByText('Provider search unavailable')).toBeVisible({ timeout: 30_000 });
    // The inline state names the cause instead of the raw HTTP response.
    await expect(page.getByText('The source had a problem.')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('503');

    // Clipboard permissions differ per engine (WebKit rejects clipboard-write), so
    // capture exactly what the app hands `navigator.clipboard.writeText` instead.
    await page.evaluate(() => {
      const writes: string[] = [];
      Reflect.set(globalThis, '__clipboardWrites', writes);
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            writes.push(text);
          },
          readText: async () => writes[writes.length - 1] ?? '',
        },
      });
    });
    await page.getByRole('button', { name: 'Copy details' }).click();
    await expect(page.getByText('Copied')).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toBe('Cause: server error · Code: provider-unavailable · Status: 503');

    // The failure marks the provider unreachable on its own surfaces too, not only here.
    await openMangaDexSettings(page);
    await expect(page.getByText('Unreachable', { exact: true })).toBeVisible({ timeout: 20_000 });
    await openSearch(page);
    // The route's URL is the empty search after navigating away; ask again so the
    // provider query is in its failed state with Retry on screen.
    await searchbox.fill('berserk');
    await expect(page.getByText('Provider search unavailable')).toBeVisible({ timeout: 30_000 });

    recovering = true;
    // The failure is attributed and retried per provider, not by reloading the page.
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(
      page
        .locator('[data-manga-card]')
        .filter({ hasText: 'Kuro no Shoukanshi' })
        .first()
        .locator('button')
        .first(),
    ).toBeVisible({
      timeout: 30_000,
    });
    expect(searchCalls).toBeGreaterThanOrEqual(2);
    await expect(page.getByText('Provider search unavailable')).toHaveCount(0);

    // A later successful call clears the badge live, on the same session's other surface.
    await openMangaDexSettings(page);
    await expect(page.getByText('Unreachable', { exact: true })).toHaveCount(0);
  });
}

test('Given 120 search results, When they mount and scroll, Then cards stay bounded and the last result is reachable', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  const fixture = JSON.parse(SEARCH_FIXTURE) as {
    data: Array<{ attributes: Record<string, unknown> }>;
  };
  const [template] = fixture.data;
  const data = Array.from({ length: 120 }, (_, index) => ({
    ...template,
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    attributes: {
      ...template?.attributes,
      title: { en: `Bulk Title ${index + 1}` },
      altTitles: [],
    },
  }));
  await routeMangaDex(page, 'search', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...fixture, data, limit: 120, total: 120 }),
    });
  });

  // A MutationObserver only fires after React's synchronous measured re-render,
  // so record the count at each DOM insertion to catch the first commit too.
  await page.addInitScript(() => {
    const selector = '[data-testid="search-results-grid"]';
    const w = window as unknown as { __maxSearchCards?: number };
    w.__maxSearchCards = 0;
    const record = (parent: Node, inserted: Node) => {
      const grid =
        (inserted instanceof Element && inserted.closest(selector)) ||
        (parent instanceof Element && parent.closest(selector));
      if (grid) {
        // Frames, not buttons: each card carries a press button and an overflow button.
        const cards = grid.querySelectorAll('[data-manga-card]').length;
        w.__maxSearchCards = Math.max(w.__maxSearchCards ?? 0, cards);
      }
    };
    // oxlint-disable-next-line typescript/unbound-method -- the originals are only invoked through .call below
    const { appendChild, insertBefore } = Node.prototype;
    Node.prototype.appendChild = function <T extends Node>(this: Node, node: T): T {
      const result = appendChild.call(this, node) as T;
      record(this, node);
      return result;
    };
    Node.prototype.insertBefore = function <T extends Node>(
      this: Node,
      node: T,
      child: Node | null,
    ): T {
      const result = insertBefore.call(this, node, child) as T;
      record(this, node);
      return result;
    };
  });

  await page.goto('/search');
  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  const firstCard = page
    .locator('[data-manga-card]')
    .filter({ has: page.locator('[data-manga-card-title]', { hasText: /^Bulk Title 1$/ }) })
    .locator('button')
    .first();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await searchbox.fill('bulk');
    try {
      await expect(firstCard).toBeVisible({ timeout: 6_000 });
      break;
    } catch {
      await searchbox.fill('');
    }
  }
  await expect(firstCard).toBeVisible();

  const grid = page.getByTestId('search-results-grid');
  const maxCards = () =>
    page.evaluate(() => (window as unknown as { __maxSearchCards: number }).__maxSearchCards);
  // The window is bounded at 48 cards, plus the one extra row (≤6 cards at this width)
  // the roving grid's rangeExtractor keeps mounted so its active card never loses the
  // tab stop while scrolling (W3.5). Still less than half of the 120 results.
  expect(await maxCards()).toBeLessThanOrEqual(54);
  // Frames, not buttons: each card carries a press button and an overflow button.
  expect(await grid.locator('[data-manga-card]').count()).toBeLessThanOrEqual(54);

  const lastCard = page
    .locator('[data-manga-card]')
    .filter({ has: page.locator('[data-manga-card-title]', { hasText: /^Bulk Title 120$/ }) })
    .locator('button')
    .first();
  await expect(lastCard).toHaveCount(0);
  await expect(async () => {
    await page.locator('main').evaluate((main) => {
      main.scrollTop = main.scrollHeight;
    });
    await expect(lastCard).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  expect(await grid.locator('[data-manga-card]').count()).toBeLessThanOrEqual(54);
});

test('Given a selected provider and a tag draft, When both are edited, Then the selection clears and the commas survive', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/search');

  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  await searchbox.fill('berserk');

  const mangadex = page.getByRole('button', { name: 'MangaDex', exact: true });
  await expect(mangadex).toBeVisible({ timeout: 30_000 });
  await mangadex.click();
  await expect(mangadex).toHaveAttribute('aria-pressed', 'true');

  const allProviders = page.getByRole('button', { name: 'All providers' });
  await allProviders.click();
  await expect(allProviders).toHaveAttribute('aria-pressed', 'true');
  await expect(mangadex).toHaveAttribute('aria-pressed', 'false');

  const tags = page.getByLabel('Included tags');
  const tagChips = tags.locator('[data-slot="token-input-token"]');
  await tags.click();
  await tags.pressSequentially('action, comedy', { delay: 20 });
  // The comma made a chip; the tag after it is still the draft and not searched yet.
  await expect(tagChips).toHaveText(['action']);
  await expect(tags).toContainText('comedy');
  expect(new URL(page.url()).searchParams.get('tags')).toBeNull();
  await tags.press('Enter');
  await expect(tagChips).toHaveText(['action', 'comedy']);
  await expect.poll(() => new URL(page.url()).searchParams.get('tags')).toBe('["action","comedy"]');
});

const QUICK_LOOK_ALPHA_ID = '11111111-1111-4111-8111-111111111111';
const QUICK_LOOK_BETA_ID = '22222222-2222-4222-8222-222222222222';

/** Two search results so arrow roving can move the Quick Look preview between titles. */
async function routeTwoQuickLookResults(page: Page): Promise<void> {
  const fixture = JSON.parse(SEARCH_FIXTURE) as {
    data: Array<Record<string, unknown>>;
  };
  const [template] = fixture.data;
  const withTitle = (id: string, title: string) => ({
    ...template,
    id,
    attributes: {
      ...((template?.attributes as Record<string, unknown> | undefined) ?? {}),
      title: { en: title },
      altTitles: [],
    },
  });
  await routeMangaDex(page, 'search', async (route) => {
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify({
        ...fixture,
        data: [
          withTitle(QUICK_LOOK_ALPHA_ID, 'Quick Look Alpha'),
          withTitle(QUICK_LOOK_BETA_ID, 'Quick Look Beta'),
        ],
        limit: 2,
        total: 2,
      }),
    });
  });
}

function quickLookCard(page: Page, title: string) {
  return page
    .locator('[data-manga-card]')
    .filter({ has: page.locator('[data-manga-card-title]', { hasText: new RegExp(`^${title}$`) }) })
    .locator('button')
    .first();
}

test('Given two search results at 1440px, When Space opens Quick Look, Then arrows move the preview, Escape closes and Enter opens the detail route', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await routeTwoQuickLookResults(page);
  await page.goto('/search');
  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  const alpha = quickLookCard(page, 'Quick Look Alpha');
  const beta = quickLookCard(page, 'Quick Look Beta');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await searchbox.fill('quick');
    try {
      await expect(alpha).toBeVisible({ timeout: 6_000 });
      break;
    } catch {
      await searchbox.fill('');
    }
  }
  await expect(alpha).toBeVisible();
  await expect(beta).toBeVisible();

  const grid = page.getByTestId('search-results-grid');
  const content = page.getByRole('region', { name: 'Search', exact: true });
  const beforeWidth = await grid.evaluate((element) => element.getBoundingClientRect().width);
  const beforeContentWidth = await content.evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  await alpha.focus();
  await page.keyboard.press('Space');

  const pane = page.getByRole('complementary', { name: 'Quick look' });
  await expect(pane).toBeVisible();
  await expect(pane).toHaveCSS('width', '360px');
  await expect(pane.getByRole('heading', { level: 2, name: 'Quick Look Alpha' })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/search');
  const afterWidth = await grid.evaluate((element) => element.getBoundingClientRect().width);
  const afterContentWidth = await content.evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  expect(afterWidth).toBeLessThan(beforeWidth);
  expect(beforeContentWidth - afterContentWidth).toBeGreaterThanOrEqual(360);
  const paneMotion = await pane
    .locator('> div')
    .first()
    .evaluate((element) => ({
      animationName: getComputedStyle(element).animationName,
      classNames: element.className,
    }));
  expect(paneMotion.animationName).not.toBe('none');
  expect(paneMotion.classNames).toContain('slide-in-from-right-6');
  expect(paneMotion.classNames).toContain('duration-standard');
  const previewMotion = await pane.getByTestId('quick-look-preview').evaluate((element) => ({
    animationName: getComputedStyle(element).animationName,
    className: element.className,
  }));
  expect(previewMotion.className).not.toContain('slide-in-from-right-6');
  expect(previewMotion.className).toContain('duration-micro');

  await page.keyboard.press('ArrowRight');
  await expect(beta).toBeFocused();
  await expect(pane.getByRole('heading', { level: 2, name: 'Quick Look Beta' })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
  await expect(beta).toBeFocused();

  // Reduced motion: the same pane opens and closes instantly, with no animation.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('Space');
  await expect(pane).toBeVisible();
  const reducedAnimation = await pane
    .locator('> div')
    .first()
    .evaluate((element) => getComputedStyle(element).animationName);
  expect(reducedAnimation).toBe('none');
  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  await page.keyboard.press('Enter');
  await page.waitForURL(/\/manga\//, { timeout: 20_000 });
  expect(page.url()).toContain(QUICK_LOOK_BETA_ID);
});

test('Given two search results at 390px, When Space is pressed on the grid, Then Quick Look opens as a Sheet and Escape returns focus to the card', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await routeTwoQuickLookResults(page);
  await page.goto('/search');
  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  const alpha = quickLookCard(page, 'Quick Look Alpha');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await searchbox.fill('quick');
    try {
      await expect(alpha).toBeVisible({ timeout: 6_000 });
      break;
    } catch {
      await searchbox.fill('');
    }
  }
  await expect(alpha).toBeVisible();

  await alpha.focus();
  await page.keyboard.press('Space');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Quick Look Alpha' })).toBeVisible();
  await expect(dialog).toContainText('Preview this title without leaving the grid.');
  await expect(page.getByRole('complementary', { name: 'Quick look' })).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(alpha).toBeFocused();
});

test('Given a provider-only search result at 1440px, When Add to library is pressed in Quick Look, Then the title is saved and listed in the library', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await routeTwoQuickLookResults(page);
  await page.goto('/search');
  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  const alpha = quickLookCard(page, 'Quick Look Alpha');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await searchbox.fill('quick');
    try {
      await expect(alpha).toBeVisible({ timeout: 6_000 });
      break;
    } catch {
      await searchbox.fill('');
    }
  }
  await expect(alpha).toBeVisible();

  await alpha.focus();
  await page.keyboard.press('Space');
  const pane = page.getByRole('complementary', { name: 'Quick look' });
  await expect(pane).toBeVisible();
  await expect(pane.getByRole('button', { name: 'Add to library' })).toBeVisible();
  await pane.getByRole('button', { name: 'Add to library' }).click();

  await expect(pane.getByRole('combobox', { name: 'Reading status' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(pane.getByRole('button', { name: 'Add to library' })).toHaveCount(0);
  await expect(page.getByText('Could not add this title to your library.')).toHaveCount(0);
  await expect(page.getByText('Added to library').first()).toBeVisible({ timeout: 10_000 });

  await waitForPingQuiet(page);
  await page.goto('/library');
  await expect(page.locator('[data-library-card]')).toHaveCount(1, { timeout: 20_000 });
});

test('Given a provider-only search result at 1440px, When Add to library is chosen from the card overflow menu, Then the title is saved with its snapshot and listed in the library', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await routeTwoQuickLookResults(page);
  await page.goto('/search');
  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  const alpha = quickLookCard(page, 'Quick Look Alpha');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await searchbox.fill('quick');
    try {
      await expect(alpha).toBeVisible({ timeout: 6_000 });
      break;
    } catch {
      await searchbox.fill('');
    }
  }
  await expect(alpha).toBeVisible();

  await page.getByRole('button', { name: 'More actions for Quick Look Alpha' }).click();
  await page.getByRole('menuitem', { name: 'Add to library' }).click();
  await expect(page.getByText('Added to library').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Could not add this title to your library.')).toHaveCount(0);
  await expect(page.getByRole('menu')).toHaveCount(0);

  await waitForPingQuiet(page);
  await page.goto('/library');
  await expect(page.locator('[data-library-card]')).toHaveCount(1, { timeout: 20_000 });
});

test('Given a Discover rail card at 1440px, When Add to library is chosen from its overflow menu, Then the title is saved and listed in the library', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/discover');
  await expect(page.getByRole('heading', { name: 'Discover' })).toBeVisible({ timeout: 30_000 });
  const card = page.locator('[data-manga-card]').filter({ hasText: 'Kuro no Shoukanshi' }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByRole('button', { name: 'More actions for Kuro no Shoukanshi' }).click();
  await expect(page.getByRole('menuitem', { name: 'Quick look' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Add to library' }).click();
  await expect(page.getByText('Added to library').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Could not add this title to your library.')).toHaveCount(0);

  await waitForPingQuiet(page);
  await page.goto('/library');
  await expect(
    page.locator('[data-library-card]').filter({ hasText: 'Kuro no Shoukanshi' }),
  ).toHaveCount(1, {
    timeout: 20_000,
  });
});

test.describe('card quick actions on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('Given a search result on a phone, When Quick look is chosen from the card’s action sheet, Then the action sheet closes and Quick Look opens', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await routeTwoQuickLookResults(page);
    await page.goto('/search');
    const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
    await expect(searchbox).toBeVisible({ timeout: 30_000 });
    const alpha = quickLookCard(page, 'Quick Look Alpha');
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await searchbox.fill('quick');
      try {
        await expect(alpha).toBeVisible({ timeout: 6_000 });
        break;
      } catch {
        await searchbox.fill('');
      }
    }
    await expect(alpha).toBeVisible();

    // The art stays clear on touch; the button is still there for a screen reader or a keyboard.
    const overflow = page.getByRole('button', { name: 'More actions for Quick Look Alpha' });
    await overflow.focus();
    await page.keyboard.press('Enter');
    const actionSheet = page.getByRole('dialog', { name: /Actions for Quick Look Alpha/ });
    await expect(actionSheet).toBeVisible();
    await actionSheet.getByRole('button', { name: 'Quick look' }).tap();

    const quickLook = page.getByRole('dialog', { name: 'Quick Look Alpha', exact: true });
    await expect(actionSheet).toHaveCount(0);
    await expect(quickLook).toBeVisible();
    await expect(quickLook).toContainText('Preview this title without leaving the grid.');
    expect(new URL(page.url()).pathname).toBe('/search');
    await page.keyboard.press('Escape');
    await expect(quickLook).toHaveCount(0);
  });

  test('Given a scrolled virtualized search result list, When a title detail page loads and Back returns, Then the scroll position is restored accurately', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    const fixture = JSON.parse(SEARCH_FIXTURE) as {
      data: Array<{ attributes: Record<string, unknown> }>;
    };
    const [template] = fixture.data;
    const data = Array.from({ length: 120 }, (_, index) => ({
      ...template,
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      attributes: {
        ...template?.attributes,
        title: { en: `Bulk Title ${index + 1}` },
        altTitles: [],
      },
    }));
    await routeMangaDex(page, 'search', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...fixture, data, limit: 120, total: 120 }),
      });
    });

    await page.goto('/search');
    const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
    await expect(searchbox).toBeVisible({ timeout: 30_000 });
    const firstCard = page
      .locator('[data-manga-card]')
      .filter({ has: page.locator('[data-manga-card-title]', { hasText: /^Bulk Title 1$/ }) })
      .locator('button')
      .first();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await searchbox.fill('bulk');
      try {
        await expect(firstCard).toBeVisible({ timeout: 6_000 });
        break;
      } catch {
        await searchbox.fill('');
      }
    }
    await expect(firstCard).toBeVisible();

    const main = page.locator('main');
    await main.evaluate((element) => {
      element.scrollTop = 1800;
    });
    await expect.poll(() => main.evaluate((element) => element.scrollTop)).toBeCloseTo(1800, 0);
    // Let the virtualized window settle at the scrolled offset.
    await page.waitForTimeout(300);
    const beforeScroll = await main.evaluate((element) => element.scrollTop);

    // Click a card that is clearly inside the visible viewport.
    const visibleCards = page.locator('[data-manga-card] [data-roving-index]');
    const visibleIndex = await visibleCards.evaluateAll((faces) =>
      faces.findIndex((face) => {
        const { top, bottom } = face.getBoundingClientRect();
        return top > 140 && bottom < window.innerHeight - 100;
      }),
    );
    expect(visibleIndex).toBeGreaterThanOrEqual(0);
    const targetCard = visibleCards.nth(visibleIndex);
    const targetTitle = (await targetCard.textContent())?.trim() ?? '';
    expect(targetTitle).toMatch(/Bulk Title \d+/);
    await targetCard.click();

    await expect(page).toHaveURL(/\/manga\//, { timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Back', exact: true }).first()).toBeVisible({
      timeout: 30_000,
    });
    // Wait for the detail page to finish settling before going Back.
    await page.waitForTimeout(500);

    await page.goBack();
    await expect(page).toHaveURL(/\/search/, { timeout: 30_000 });
    await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 30_000 });
    // Past the return's own frames so any late shrink/correction is caught.
    await page.waitForTimeout(500);

    const afterScroll = await main.evaluate((element) => element.scrollTop);
    expect(
      Math.abs(afterScroll - beforeScroll),
      `scroll ${beforeScroll} -> ${afterScroll}`,
    ).toBeLessThanOrEqual(8);
  });
});
