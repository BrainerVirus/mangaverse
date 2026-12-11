import { readFileSync } from 'node:fs';
import { expect, type Page, type Route } from '@playwright/test';
import { fixturesDir, reloadDurable, test, waitForPingQuiet } from './helpers.js';

test.describe.configure({ timeout: 120_000 });

const SUPABASE_HOST = 'supabase.e2e.test';
const EMAIL = 'reader@example.test';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    headers: { ...CORS, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** The minimal fake sync host for the app's own sign-in flow. */
async function fakeSupabase(page: Page): Promise<void> {
  await page.route(
    (url) => url.hostname === SUPABASE_HOST,
    (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      if (path === '/auth/v1/otp') return json(route, {});
      if (path === '/auth/v1/verify' || path === '/auth/v1/token') {
        return json(route, {
          access_token: 'e2e-access',
          refresh_token: 'e2e-refresh',
          expires_in: 3600,
          user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email: EMAIL },
        });
      }
      if (path === '/rest/v1/accounts') return json(route, [{ generation: 0 }]);
      if (path === '/rest/v1/rpc/push') {
        return json(route, { accepted: [], rejected: [], server_time: new Date().toISOString() });
      }
      if (path === '/rest/v1/rpc/pull') {
        return json(route, { cursor: 0, has_more: false, records: [], setting_fields: [] });
      }
      return json(route, { message: 'unexpected' }, 404);
    },
  );
}

/**
 * Signs in through the app's own form. A signed-out profile now renders the
 * compact sign-in prompt instead of the retryable provider error row (decision
 * 78e75e0d), so the Retry recovery below runs with a real local session.
 */
async function signIn(page: Page): Promise<void> {
  await page.goto('/settings/app');
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: 20_000 });
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  await page.getByLabel('One-time code').fill('123456');
  await page.getByRole('button', { name: 'Verify code', exact: true }).click();
  const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  await preview.getByRole('button', { name: /^Upload to / }).click();
  await expect(preview).toBeHidden({ timeout: 20_000 });
}

/** Opens Extensions through the desktop sidebar or the mobile More sheet, without a reload. */
async function openExtensions(page: Page): Promise<void> {
  if ((await page.getByRole('link', { name: 'Extensions' }).count()) === 0) {
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
  }
  await page.getByRole('link', { name: 'Extensions' }).click();
  await expect(page.getByRole('heading', { name: 'Extensions' })).toBeVisible({ timeout: 20_000 });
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
    await expect(page.getByRole('button', { name: 'All providers' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'MangaDex' })).toBeVisible();

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await searchbox.fill('berserk');
      try {
        await expect(page.getByRole('button', { name: 'Kuro no Shoukanshi' })).toBeVisible({
          timeout: 6_000,
        });
        break;
      } catch {
        await searchbox.fill('');
      }
    }

    // Provider attribution stays on the card; filters appear only with a query.
    await expect(page.getByText('mangadex').first()).toBeVisible();
    await expect(page.getByLabel('Sort results')).toBeVisible();

    await page.getByLabel('Language filter').fill('en');
    await page.getByRole('button', { name: 'Save search' }).click();
    const dialog = page.getByRole('dialog');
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

    // The URL restores the query and filters across reload.
    await expect(page.getByRole('searchbox', { name: 'Search manga' })).toHaveValue('berserk');
    await expect(page.getByLabel('Language filter')).toHaveValue('en');

    // Applying a saved search must actually restore it, not coincide with state.
    await page.getByRole('searchbox', { name: 'Search manga' }).fill('');
    await expect(page.getByRole('searchbox', { name: 'Search manga' })).toHaveValue('');
    await page.getByRole('button', { name: 'Berserk in English', exact: true }).click();
    await expect(page.getByRole('searchbox', { name: 'Search manga' })).toHaveValue('berserk');
    await expect(page.getByLabel('Language filter')).toHaveValue('en');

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

  test(`Given one failing provider at ${viewport.label}px, When the search refuses, Then signed out shows the prompt and a signed-in Retry recovers`, async ({
    page,
    quickOnboarding,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    let searchCalls = 0;
    let recovering = false;
    // Registered after the shared fixture route, so it wins for the search call.
    await page.route('**/api.mangadex.org/manga**', async (route) => {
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

    await page.goto('/search');
    const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
    await expect(searchbox).toBeVisible({ timeout: 30_000 });

    // Signed out, a refused provider is the compact prompt: no error card, no
    // Retry, and the heading makes no result claim while nothing can answer.
    await searchbox.fill('berserk');
    const prompt = page.getByTestId('provider-sign-in-prompt');
    await expect(prompt).toBeVisible({ timeout: 30_000 });
    await expect(prompt).toContainText('Sign in to browse providers');
    await expect(page.getByText('Provider search unavailable')).toHaveCount(0);
    await expect(page.getByText(/^\d+ results?$/)).toHaveCount(0);

    // The retryable failure row belongs to a real session; sign in and ask again.
    await fakeSupabase(page);
    await signIn(page);
    await page.goto('/search');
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
    await openExtensions(page);
    const providerCard = page.getByTestId('provider-card').filter({ hasText: 'MangaDex' });
    await expect(providerCard.getByText('Unreachable')).toBeVisible({ timeout: 20_000 });
    await expect(providerCard.getByRole('status', { name: /MangaDex unreachable/ })).toBeVisible();
    await openSearch(page);
    // The route's URL is the empty search after navigating away; ask again so the
    // provider query is in its failed state with Retry on screen.
    await searchbox.fill('berserk');
    await expect(page.getByText('Provider search unavailable')).toBeVisible({ timeout: 30_000 });

    recovering = true;
    // The failure is attributed and retried per provider, not by reloading the page.
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Kuro no Shoukanshi' })).toBeVisible({
      timeout: 30_000,
    });
    expect(searchCalls).toBeGreaterThanOrEqual(2);
    await expect(page.getByText('Provider search unavailable')).toHaveCount(0);

    // A later successful call clears the badge live, on the same session's other surface.
    await openExtensions(page);
    await expect(
      page.getByTestId('provider-card').filter({ hasText: 'MangaDex' }).getByText('Unreachable'),
    ).toHaveCount(0);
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
  await page.route('**/api.mangadex.org/manga?**', async (route) => {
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
        const cards = grid.querySelectorAll('button').length;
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
  const firstCard = page.getByRole('button', { name: /Bulk Title 1\b/ });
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
  expect(await maxCards()).toBeLessThanOrEqual(48);
  expect(await grid.getByRole('button').count()).toBeLessThanOrEqual(48);

  const lastCard = page.getByRole('button', { name: /Bulk Title 120\b/ });
  await expect(lastCard).toHaveCount(0);
  await expect(async () => {
    await page.locator('main').evaluate((main) => {
      main.scrollTop = main.scrollHeight;
    });
    await expect(lastCard).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  expect(await grid.getByRole('button').count()).toBeLessThanOrEqual(48);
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
  await tags.click();
  await tags.pressSequentially('action, comedy', { delay: 20 });
  await expect(tags).toHaveValue('action, comedy');
  await tags.press('Enter');
  await expect(tags).toHaveValue('action, comedy');
});
