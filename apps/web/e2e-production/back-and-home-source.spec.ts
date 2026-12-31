import { expect, type Page, type Request } from '@playwright/test';

import {
  E2E_ACCOUNT_EMAIL,
  finishOnboarding,
  grayscalePng,
  openOnboarding,
  routeAuthBroker,
  settledBox,
  signInOnLanding,
  test,
  waitForPingQuiet,
} from './helpers.js';
import { gatewayTarget } from './mangadex-route.js';
import { canonicalText, createPublisherKey, signedBundle } from './signed-recipe.js';

// #902 (round chevron back on sub-pages) and #903 (home source + one-time guide + open wisp).
test.describe.configure({ timeout: 150_000 });

const FAMILY = 'https://family.example.org';
const SESSION_TOKEN = [{ alg: 'none' }, { session_id: 'eeeeeeee-eeee-4eee-8eee-000000000002' }, {}]
  .map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'))
  .join('.');

const text = (en: string, es = en) => ({ en, es });

function secondDiscoverRecipe(id: string, name: string) {
  const host = `${id}.example.org`;
  return {
    schemaVersion: 2,
    id,
    name,
    version: '1.0.0',
    source: `https://${host}`,
    domains: [host],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['browseLatest', 'search'],
    sections: { latest: { operation: 'browseLatest' } },
    operations: {
      browseLatest: {
        response: 'json',
        request: {
          method: 'GET',
          url: `https://${host}/latest?page={page}`,
          params: {
            page: { type: 'integer', min: 1, max: 100, default: 1 },
          },
        },
        language: { mode: 'none' },
        pagination: { mode: 'page', pageParam: 'page' },
        items: 'json.data[]',
        map: {
          mangaId: 'id',
          title: 'title',
          coverUrl: 'cover',
          latestChapter: 'chapter',
          latestChapterAt: 'at',
        },
      },
      search: {
        response: 'json',
        request: {
          method: 'GET',
          url: `https://${host}/search?q={query}`,
          params: { query: { type: 'string', required: false, default: '' } },
        },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title', coverUrl: 'cover' },
      },
    },
  };
}

interface KumoTitle {
  readonly id: string;
  readonly title: string;
  readonly cover: string;
  readonly chapter?: string;
  readonly at?: string;
}

const KUMO = 'https://kumo-discover.example.org';
const COVER = `${KUMO}/cover.png`;
const KUMO_BLADE: readonly KumoTitle[] = [{ id: 'kumo-1', title: 'Kumo Blade', cover: COVER }];

async function openFixtureStoreWithDiscoverSource(
  page: Page,
  titles: readonly KumoTitle[] = KUMO_BLADE,
) {
  const catalogKey = await createPublisherKey('mangaverse', 'mangaverse-catalog-nightly-v1');
  const family = await createPublisherKey('family');
  const kumo = secondDiscoverRecipe('kumo-discover', 'Kumo Discover');
  const url = `${FAMILY}/kumo-discover-1.0.0.json`;
  const { body, descriptor } = await signedBundle(url, JSON.stringify(kumo), family, {
    revision: 1,
  });

  await routeAuthBroker(page.context(), async (requestUrl) => {
    const { pathname } = new URL(String(requestUrl));
    if (pathname === '/rest/v1/accounts') return Response.json([{ generation: 0 }]);
    if (pathname === '/rest/v1/rpc/session_state') {
      return Response.json({ status: 'active', cutover_enabled: true });
    }
    return Response.json({
      access_token: SESSION_TOKEN,
      refresh_token: 'fixture-cookie',
      expires_in: 3600,
      user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email: E2E_ACCOUNT_EMAIL },
    });
  });
  await signInOnLanding(page);
  await openOnboarding(page);
  await finishOnboarding(page);

  const isTeardownError = (error: unknown): boolean =>
    page.isClosed() ||
    (error instanceof Error &&
      /target (page|closed)|has been (closed|disposed)/i.test(error.message));

  await page.route(/\.js(\?|$)/, async (route) => {
    if (page.isClosed()) {
      await route.abort('failed').catch(() => {});
      return;
    }
    const response = await route
      .fetch({
        headers: { ...route.request().headers(), connection: 'close' },
      })
      .catch((error: unknown) => {
        if (isTeardownError(error)) return null;
        throw error;
      });
    if (response === null || page.isClosed()) {
      await route.abort('failed').catch(() => {});
      return;
    }
    const textBody = await response.text().catch((error: unknown) => {
      if (isTeardownError(error)) return null;
      throw error;
    });
    if (textBody === null || page.isClosed()) {
      await route.abort('failed').catch(() => {});
      return;
    }
    await route
      .fulfill({
        response,
        body: textBody
          .replaceAll('mangaverse-channel:stable', 'mangaverse-channel:nightly')
          .replaceAll('PgdXCloJAkB03iFke1Lnb6M2sGE39Ztt9gAvi6GE4Po', catalogKey.key.publicKey),
      })
      .catch((error: unknown) => {
        if (isTeardownError(error)) return;
        throw error;
      });
  });

  await page.route(url, (route) =>
    route.fulfill({
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body,
    }),
  );

  // A signed-in reader's shop answers through the gateway, whose address does not name the shop.
  const target = (request: Request) => gatewayTarget(request) || request.url();
  await page.route(
    (address) => address.hostname === 'gateway.e2e.test' || address.origin === KUMO,
    (route) => {
      const asked = new URL(target(route.request()));
      if (route.request().method() === 'OPTIONS' || asked.origin !== KUMO) return route.fallback();
      const headers = { 'access-control-allow-origin': '*' };
      if (asked.pathname === '/cover.png') {
        return route.fulfill({ headers, contentType: 'image/png', body: grayscalePng(200, 300) });
      }
      // One page of titles, then none.
      const data = (asked.searchParams.get('page') ?? '1') === '1' ? titles : [];
      return route.fulfill({
        headers,
        contentType: 'application/json',
        body: JSON.stringify({ data }),
      });
    },
  );

  await page.route('**/rest/v1/rpc/get_catalog', async (route) => {
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*, authorization',
      'content-type': 'application/json',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const document = {
      formatVersion: 1,
      catalogId: 'mangaverse',
      channel: 'nightly',
      revision: 1,
      issuedAt: '2026-12-01T00:00:00Z',
      keyId: catalogKey.key.keyId,
      publisherKeys: [family.key],
      revokedKeys: [],
      revokedDigests: [],
      sources: [
        {
          id: 'kumo-discover',
          name: kumo.name,
          kind: 'manga',
          pitch: text('Reads kumo'),
          description: text('Kumo Discover test source.'),
          releaseNotes: text('Initial.'),
          publishedAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
          status: 'available',
          platforms: ['desktop', 'web'],
          bundleUrl: url,
          descriptor,
          webReleases: [
            {
              recipeDigest: descriptor.digest,
              gatewayVersion: '1.0.0',
              gatewayDigest: 'd'.repeat(64),
            },
          ],
        },
      ],
    };
    const signature = await catalogKey.sign(`mangaverse.catalog.v1\n${canonicalText(document)}`);
    return route.fulfill({
      headers,
      body: JSON.stringify({
        status: 'current',
        revision: 1,
        envelope: JSON.stringify({ ...document, signature }),
      }),
    });
  });
}

async function installKumo(page: Page) {
  await page.goto('/extensions?view=list');
  await expect(page.getByTestId('store-page')).toHaveAttribute('data-store-state', 'open', {
    timeout: 30_000,
  });

  await page.getByRole('link', { name: /^Kumo Discover/ }).click();
  const details = page.getByTestId('source-details');
  await details.getByRole('button', { name: 'Install Kumo Discover' }).click();
  const review = page.getByTestId('source-review');
  await expect(review.getByRole('button', { name: 'Install' })).toBeEnabled({ timeout: 20_000 });
  await review.getByRole('button', { name: 'Install' }).click();
}

for (const { name, viewport } of [
  { name: 'phone', viewport: { width: 390, height: 844 } },
  { name: 'tablet', viewport: { width: 834, height: 1112 } },
  { name: 'desktop', viewport: { width: 1440, height: 900 } },
] as const) {
  test(`Given a ${name}, Then Discover list sub-pages show the round chevron back on the title line without the parent Discover header (#902)`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto('/discover');
    await expect(page.locator('[data-manga-card]').first()).toBeVisible({ timeout: 30_000 });
    await waitForPingQuiet(page);

    await page
      .getByRole('button', { name: /^See all/ })
      .first()
      .click();
    const back = page.locator('[data-page-back]');
    const heading = page.getByRole('heading', { level: 1 });
    await expect(back).toBeVisible({ timeout: 20_000 });
    await expect(heading).toBeVisible();
    await expect(heading).not.toHaveText('Discover');
    await expect(
      page.getByText('Browse trending, popular, latest and more from your enabled shops.'),
    ).toHaveCount(0);

    const backBox = await settledBox(back);
    const headingBox = await settledBox(heading);
    expect(backBox.width).toBeCloseTo(44, 0);
    expect(backBox.height).toBeCloseTo(44, 0);
    expect(backBox.x + backBox.width).toBeLessThanOrEqual(headingBox.x + 1);
    expect(
      Math.abs(backBox.y + backBox.height / 2 - (headingBox.y + headingBox.height / 2)),
    ).toBeLessThanOrEqual(12);
    const radius = await back.evaluate((el) =>
      Number.parseFloat(getComputedStyle(el).borderRadius),
    );
    expect(radius).toBeGreaterThanOrEqual(22);

    await back.click();
    await expect(page.getByRole('heading', { level: 1, name: 'Discover' })).toBeVisible({
      timeout: 20_000,
    });
  });
}

test('Given Settings sub-pages, Then phone shows the round chevron back on the title line and desktop split hides it (#902)', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/settings/app');
  const back = page.getByRole('button', { name: 'All settings' });
  const heading = page.getByRole('heading', { level: 1, name: 'App settings' });
  await expect(back).toBeVisible({ timeout: 20_000 });
  await expect(heading).toBeVisible();

  const backBox = await settledBox(back);
  const headingBox = await settledBox(heading);
  expect(backBox.width).toBeCloseTo(44, 0);
  expect(backBox.height).toBeCloseTo(44, 0);
  expect(backBox.x + backBox.width).toBeLessThanOrEqual(headingBox.x + 1);
  expect(
    Math.abs(backBox.y + backBox.height / 2 - (headingBox.y + headingBox.height / 2)),
  ).toBeLessThanOrEqual(12);

  await page.setViewportSize({ width: 834, height: 1112 });
  await expect(back).toBeVisible();
  const tabletBackBox = await settledBox(back);
  expect(tabletBackBox.width).toBeCloseTo(44, 0);
  expect(tabletBackBox.height).toBeCloseTo(44, 0);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(back).toBeHidden();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(back).toBeVisible();
  await back.click();
  await expect(page).toHaveURL(/\/settings$/);

  // Standalone Settings/Data/Advanced sub-pages outside /settings/* also provide Back to Settings.
  for (const [path, headingName] of [
    ['/backup', 'Backup & Restore'],
    ['/storage', 'Storage'],
    ['/theme', 'Theme'],
    ['/advanced/diagnostics', 'Diagnostics'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: headingName })).toBeVisible({
      timeout: 20_000,
    });
    const subpageBack = page.getByRole('button', { name: 'All settings' });
    await expect(subpageBack).toBeVisible();
    await subpageBack.click();
    await expect(page).toHaveURL(/\/settings$/);
  }
});

test('Given a second Discover source is installed, Then the one-time guide runs once, skipping keeps home, and Discover pill house changes home (#903)', async ({
  page,
  noServiceWorker,
  mockMangaDex,
}) => {
  await openFixtureStoreWithDiscoverSource(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await installKumo(page);

  const sheet = page.getByTestId('home-source-sheet');
  await expect(sheet).toBeVisible({ timeout: 20_000 });
  await expect(sheet).toContainText('Which one is home?');
  await expect(sheet).toContainText('MangaDex');
  await expect(sheet).toContainText('Kumo Discover');
  await sheet.getByRole('button', { name: 'Skip' }).click();
  await expect(sheet).toHaveCount(0);

  // Reloading never shows the one-time guide again, and Discover opens on MangaDex.
  await page.goto('/discover');
  const pill = page.locator('[data-dock-pill]');
  await expect(pill).toHaveAccessibleName('Shop: MangaDex', { timeout: 30_000 });
  await expect(page.getByTestId('home-source-sheet')).toHaveCount(0);

  // Open the source pill: house icons sit left of each source, and the wisp stays behind the list.
  await pill.click();
  const dialog = page.getByRole('dialog', { name: 'Shop' });
  await expect(dialog).toBeVisible();
  const wispZ = await dialog
    .locator('svg[data-wisp="open"]')
    .evaluate((el) => Number(getComputedStyle(el).zIndex));
  expect(wispZ).toBeLessThan(0);

  const mdHome = dialog.getByRole('button', { name: 'MangaDex is your home shop' });
  const kumoHome = dialog.getByRole('button', { name: 'Set Kumo Discover as home shop' });
  await expect(mdHome).toHaveAttribute('aria-pressed', 'true');
  await expect(kumoHome).toHaveAttribute('aria-pressed', 'false');

  const kumoHomeBox = await settledBox(kumoHome);
  const kumoRowBox = await settledBox(
    dialog.getByRole('button', { name: 'Kumo Discover', exact: true }),
  );
  expect(kumoHomeBox.x + kumoHomeBox.width).toBeLessThanOrEqual(kumoRowBox.x + 1);

  await kumoHome.click();
  await expect(
    dialog.getByRole('button', { name: 'Kumo Discover is your home shop' }),
  ).toHaveAttribute('aria-pressed', 'true');

  // Reopening Discover without a URL provider now lands on Kumo Discover.
  await page.goto('/library');
  await page.goto('/discover');
  await expect(pill).toHaveAccessibleName('Shop: Kumo Discover', { timeout: 30_000 });
});

test('Given a shop that dates its chapters, Then the new-chapters list is grouped by time, and its row of times stays in reach, follows the list and jumps', async ({
  page,
  noServiceWorker,
  mockMangaDex,
}, testInfo) => {
  const now = Date.now();
  const hoursAgo = [0.2, 0.5, 49, 73, 97, 24 * 9, 24 * 45, 24 * 400];
  const titles = hoursAgo.flatMap((hours, group) =>
    Array.from({ length: 6 }, (_, index) => ({
      id: `kumo-${group}-${index}`,
      title: `Kumo ${group} ${index}`,
      cover: COVER,
      chapter: String(240 - group * 6 - index),
      at: new Date(now - hours * 3_600_000).toISOString(),
    })),
  );
  await openFixtureStoreWithDiscoverSource(page, titles);
  await page.setViewportSize({ width: 390, height: 844 });
  await installKumo(page);
  await page.getByTestId('home-source-sheet').getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByTestId('home-source-sheet')).toHaveCount(0);
  await waitForPingQuiet(page);

  await page.goto('/discover?provider=kumo-discover');
  await page.getByTestId('discover-section-latest-see-all').click();
  const list = page.getByTestId('discover-expanded-section');
  await expect(list.getByRole('heading', { level: 2, name: 'Last hour' })).toBeVisible({
    timeout: 30_000,
  });
  const times = list.getByRole('radiogroup', { name: 'Jump to a time' });
  await expect(times.getByRole('radio', { name: 'Last hour' })).toBeChecked();
  await page.screenshot({ path: testInfo.outputPath('phone-top.png') });

  // The row follows the reader down the list and never leaves the screen.
  const main = page.locator('main');
  const lastWeek = list.getByRole('heading', { level: 2, name: 'Last week' });
  await expect
    .poll(async () => {
      await main.evaluate((node) => node.scrollBy(0, 300));
      return times.getByRole('radio', { name: 'Last hour' }).isChecked();
    })
    .toBe(false);
  // Going down brings older chapters, and each new time joins the row.
  await expect
    .poll(async () => {
      await main.evaluate((node) => node.scrollBy(0, 600));
      return times.getByRole('radio', { name: 'Last week' }).count();
    })
    .toBe(1);
  await expect(times).toBeInViewport({ ratio: 1 });

  // A press brings the time under the row, not behind it.
  await times.getByRole('radio', { name: 'Last week' }).click();
  await expect(times.getByRole('radio', { name: 'Last week' })).toBeChecked();
  const heading = await settledBox(lastWeek);
  const row = await settledBox(times);
  expect(heading.y).toBeGreaterThanOrEqual(row.y + row.height);
  expect(heading.y).toBeLessThan(row.y + row.height + 40);
  await expect(times.getByRole('radio', { name: 'Last week' })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath('phone-jump.png') });

  await page.setViewportSize({ width: 1440, height: 900 });
  await settledBox(times);
  await page.screenshot({ path: testInfo.outputPath('desktop.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
});
