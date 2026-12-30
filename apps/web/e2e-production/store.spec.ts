import { expect, type Page } from '@playwright/test';

import {
  E2E_ACCOUNT_EMAIL,
  finishOnboarding,
  openOnboarding,
  routeAuthBroker,
  settledBox,
  signInOnLanding,
  test,
} from './helpers.js';
import { widthUse } from './wide-layout.js';
import { canonicalText, createPublisherKey, signedBundle } from './signed-recipe.js';

test.describe.configure({ timeout: 180_000 });

type Json = Readonly<Record<string, unknown>>;

const FAMILY = 'https://family.example.org';
/** The server refuses a token without a session id, so the app does not even ask with one. */
const SESSION_TOKEN = [{ alg: 'none' }, { session_id: 'eeeeeeee-eeee-4eee-8eee-000000000001' }, {}]
  .map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'))
  .join('.');
const text = (en: string, es = en) => ({ en, es });

function recipe(id: string, name: string, extra: Json = {}): Json & { readonly version: string } {
  const host = `${id}.example.org`;
  return {
    schemaVersion: 1,
    id,
    name,
    version: '1.0.0',
    source: `https://${host}`,
    domains: [host],
    languages: ['es'],
    contentFlags: { nsfw: false, suggestive: false, violence: true },
    capabilities: ['search'],
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'GET',
          url: `https://${host}/search?q={query}`,
          params: { query: { type: 'string', required: false, default: '' } },
        },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
    ...extra,
  };
}

/**
 * A store on the production build, without a change to it: the served scripts get this run's
 * channel and catalogue key in place of the real ones, so the app verifies a catalogue that
 * only this run can sign. The real keys stay the only ones in the bundle.
 */
async function openFixtureStore(page: Page) {
  const catalogKey = await createPublisherKey('mangaverse', 'mangaverse-catalog-nightly-v1');
  const family = await createPublisherKey('family');
  const state = {
    answer: 'current' as 'current' | 'fail',
    sources: [] as Json[],
    revision: 0,
    /** Extra fields of the signed list. */
    extra: {} as Json,
    asked: 0,
    /** The next answers wait for it. */
    hold: Promise.resolve(),
  };

  await routeAuthBroker(page.context(), async (url) => {
    const { pathname } = new URL(String(url));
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

  await page.route(/\.js(\?|$)/, async (route) => {
    // Playwright keeps these sockets open for its next fetch, and the server closes one that was
    // idle for some seconds: a fetch at that moment dies with ECONNRESET (#863). So none is reused.
    const response = await route.fetch({
      headers: { ...route.request().headers(), connection: 'close' },
    });
    const body = await response.text();
    await route.fulfill({
      response,
      body: body
        .replaceAll('mangaverse-channel:stable', 'mangaverse-channel:nightly')
        .replaceAll('PgdXCloJAkB03iFke1Lnb6M2sGE39Ztt9gAvi6GE4Po', catalogKey.key.publicKey),
    });
  });
  await page.route('**/rest/v1/rpc/get_catalog', async (route) => {
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*, authorization',
      'content-type': 'application/json',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    state.asked += 1;
    await state.hold;
    if (state.answer === 'fail') return route.fulfill({ status: 429, headers, body: '{}' });
    const document = {
      formatVersion: 1,
      catalogId: 'mangaverse',
      channel: 'nightly',
      revision: state.revision,
      issuedAt: '2026-12-01T00:00:00Z',
      keyId: catalogKey.key.keyId,
      publisherKeys: [family.key],
      revokedKeys: [],
      revokedDigests: [],
      sources: state.sources,
      ...state.extra,
    };
    const signature = await catalogKey.sign(`mangaverse.catalog.v1\n${canonicalText(document)}`);
    return route.fulfill({
      headers,
      body: JSON.stringify({
        status: 'current',
        revision: state.revision,
        envelope: JSON.stringify({ ...document, signature }),
      }),
    });
  });

  const entry = async (
    document: ReturnType<typeof recipe>,
    extra: Json = {},
    signed: Json = {},
  ) => {
    const id = String(document.id);
    const url = `${FAMILY}/${id}-${document.version}.json`;
    const { body, descriptor } = await signedBundle(url, JSON.stringify(document), family, {
      revision: Number(document.version.split('.')[1]) + 1,
      ...signed,
    });
    await page.route(url, (route) =>
      route.fulfill({
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body,
      }),
    );
    return {
      id,
      name: document.name,
      kind: 'manga',
      pitch: text(`Reads ${id}`, `Lee ${id}`),
      description: text(`Everything about ${id}.`, `Todo sobre ${id}.`),
      releaseNotes: text('Faster search.', 'Busca más rápido.'),
      publishedAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      status: 'available',
      platforms: ['desktop', 'web'],
      bundleUrl: url,
      descriptor,
      webReleases: [
        { recipeDigest: descriptor.digest, gatewayVersion: '1.0.0', gatewayDigest: 'd'.repeat(64) },
      ],
      ...extra,
    };
  };
  const others = await Promise.all([
    entry(recipe('tinta', 'Librería Tinta', { languages: ['es', 'en'] })),
    entry(recipe('faro', 'Faro Comics', { languages: ['en'] }), {
      kind: 'comic',
      status: 'paused',
      pausedReason: text('The site is moving.', 'El sitio se muda.'),
    }),
    entry(recipe('volga', 'Volga Read', { languages: ['ru'] }), {
      platforms: ['desktop'],
      webReleases: [],
    }),
    entry(recipe('nube', 'Nube Toons'), { kind: 'webtoon' }, { minHostVersion: '99.0.0' }),
    entry(
      recipe('noche', 'Medianoche', {
        contentFlags: { nsfw: true, suggestive: true, violence: false },
      }),
    ),
  ]);
  const publish = async (kumo: Json) => {
    state.revision += 1;
    state.sources = [
      await entry(recipe('kumo', 'Kumo Scans', kumo), { kind: 'manhwa' }),
      ...others,
    ];
  };
  const withdraw = () => {
    state.revision += 1;
    state.sources = others;
  };
  await publish({});
  return { state, publish, withdraw };
}

type Fixture = Awaited<ReturnType<typeof openFixtureStore>>;

const isOpen = (page: Page) =>
  expect(store(page)).toHaveAttribute('data-store-state', 'open', { timeout: 30_000 });

/** The next loads run seven hours later, when the saved list is due for a refresh. */
async function sevenHoursLater(page: Page) {
  await page.addInitScript(() => {
    const ahead = 7 * 60 * 60_000;
    const RealDate = Date;
    globalThis.Date = new Proxy(RealDate, {
      construct: (target, input: [number]) =>
        input.length === 0 ? new target(RealDate.now() + ahead) : new target(...input),
      get: (target, key) =>
        key === 'now' ? () => RealDate.now() + ahead : Reflect.get(target, key),
    });
  });
}

/** The list is old, and its background refresh is on the way until `answer` is called. */
async function reloadWithRefreshUnderWay(page: Page, { state }: Fixture) {
  let release = () => {};
  state.hold = new Promise((resolve) => (release = resolve));
  state.asked = 0;
  await sevenHoursLater(page);
  await page.reload();
  await isOpen(page);
  return {
    answer: async () => {
      await expect.poll(() => state.asked, { timeout: 60_000 }).toBeGreaterThan(0);
      release();
    },
  };
}

const store = (page: Page) => page.getByTestId('store-page');
const details = (page: Page) => page.getByTestId('source-details');
const review = (page: Page) => page.getByTestId('source-review');
const row = (page: Page, name: string) =>
  page.getByRole('link', { name: new RegExp(`^${name}, `) });
/** A row only opens the details, which have what can be done. */
async function openRow(page: Page, name: string) {
  await row(page, name).click();
  await expect(details(page)).toBeVisible();
}
const action = (page: Page, name: string) => details(page).getByRole('button', { name });
async function reviewKumo(page: Page) {
  await openRow(page, 'Kumo Scans');
  await action(page, 'Install Kumo Scans').click();
}

/** Screenshots for a review by eye, only when a folder is given. */
async function shot(page: Page, name: string) {
  const folder = process.env.STORE_SHOTS;
  if (folder !== undefined) await page.screenshot({ path: `${folder}/${name}.png` });
}

async function expectNoSidewaysScroll(page: Page) {
  const spill = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(spill).toBeLessThanOrEqual(0);
}

test('Given the stable app, the store is there too', async ({
  page,
  noServiceWorkerOnboarding,
}) => {
  await page.goto('/extensions?view=list');
  await expect(page.getByRole('heading', { level: 1, name: 'Store' })).toBeVisible();
  await expect(store(page)).toHaveCount(1);
  await expect(page.getByRole('link', { name: /^MangaDex, .*Installed/ })).toBeVisible();
});

test('Given the nightly store, a reader finds, installs and updates a source', async ({
  page,
  noServiceWorker,
}) => {
  const fixture = await openFixtureStore(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/extensions?view=list');
  await expect(store(page)).toHaveAttribute('data-store-state', 'open', { timeout: 30_000 });

  await test.step('every state has its words and only what it can do', async () => {
    await expect(page.getByRole('link', { name: /^MangaDex, .*Installed/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Faro Comics, .*Paused/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Volga Read, .*Desktop only/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Medianoche/ })).toHaveCount(0);
    await expect(store(page).locator('[data-source]').getByRole('button')).toHaveCount(0);
    await shot(page, 'list-1440');
    await openRow(page, 'Nube Toons');
    await expect(action(page, 'Update the app Nube Toons')).toBeEnabled();
    await page.keyboard.press('Escape');
    await openRow(page, 'Volga Read');
    await expect(details(page).getByRole('button', { name: /Volga Read$/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(details(page)).toBeHidden();
  });

  await test.step('search and filters', async () => {
    await page.getByRole('searchbox', { name: 'Find a shop' }).fill('libreria');
    await expect(store(page).locator('[data-source]')).toHaveCount(1);
    await page.getByRole('searchbox', { name: 'Find a shop' }).fill('zzz');
    await expect(store(page).getByText(/No shop matches/)).toBeVisible();
    await page.getByRole('searchbox', { name: 'Find a shop' }).fill('');
    await page.getByRole('radio', { name: 'Webtoon' }).click();
    await expect(store(page).locator('[data-source]')).toHaveCount(1);
    await page.getByRole('radio', { name: 'All types' }).click();
  });

  await test.step('details open by link, and Back closes them', async () => {
    const faro = row(page, 'Faro Comics');
    await faro.focus();
    await page.keyboard.press('Enter');
    await expect(details(page)).toContainText('The site is moving.');
    await expect(page).toHaveURL(/source=faro/);
    await page.goBack();
    await expect(details(page)).toBeHidden();
    await faro.click();
    await expect(details(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(details(page)).toBeHidden();
    await expect(faro).toBeFocused();
    await expect(page).not.toHaveURL(/source=/);
  });

  await test.step('nothing is installed before the reader confirms', async () => {
    await page.getByRole('link', { name: /^Kumo Scans/ }).click();
    await details(page).getByRole('button', { name: 'Install Kumo Scans' }).click();
    await expect(review(page)).toBeVisible();
    for (const fact of [
      `${FAMILY}/kumo-1.0.0.json`,
      'Verified publisher',
      'family · verified signature',
      '1.0.0',
      'Spanish',
      'kumo.example.org',
      'Violence',
      'Search',
    ]) {
      await expect(review(page)).toContainText(fact);
    }
    await expect(review(page).getByTestId('source-facts')).toContainText(/[a-f0-9]{64}/);
    await expect(review(page).getByRole('button', { name: 'Install' })).toBeEnabled();
    // The details made room for it.
    await expect(details(page)).toBeHidden();
    await shot(page, 'review-1440');
    await review(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(details(page).getByRole('button', { name: 'Install Kumo Scans' })).toBeVisible();
    await expect(review(page)).toBeHidden();
    await expect(details(page)).toBeInViewport({ ratio: 1 });
    await shot(page, 'details-1440');
    await details(page).getByRole('button', { name: 'Install Kumo Scans' }).click();
    await review(page).getByRole('button', { name: 'Install' }).click();
    await expect(details(page).getByRole('button', { name: 'Explore Kumo Scans' })).toBeVisible({
      timeout: 20_000,
    });
    await page.keyboard.press('Escape');
  });

  await test.step('an update that adds a site is reviewed', async () => {
    await fixture.publish({
      version: '1.1.0',
      domains: ['kumo.example.org', 'images.example.org'],
    });
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(row(page, 'Kumo Scans')).toHaveAccessibleName(/Update/, { timeout: 20_000 });
    await openRow(page, 'Kumo Scans');
    await action(page, 'Review Kumo Scans').click();
    await expect(review(page).getByTestId('update-additions')).toContainText(
      'It will connect to a new site.',
    );
    await expect(review(page)).toContainText('+ images.example.org');
    await expect(review(page)).toContainText('1.0.0 → 1.1.0');
    await shot(page, 'update-1440');
    await review(page).getByRole('button', { name: 'Update' }).click();
    await expect(review(page)).toBeHidden({ timeout: 20_000 });
    await expect(action(page, 'Explore Kumo Scans')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(details(page)).toBeHidden();
  });

  await test.step('an update that asks for nothing new applies automatically', async () => {
    await fixture.publish({
      version: '1.2.0',
      domains: ['kumo.example.org', 'images.example.org'],
    });
    const bundleFetched = page.waitForResponse(
      (res) => res.url().endsWith('/kumo-1.2.0.json') && res.status() === 200,
    );
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await bundleFetched;
    await openRow(page, 'Kumo Scans');
    await expect(details(page)).toContainText('v1.2.0', { timeout: 20_000 });
    await expect(action(page, 'Explore Kumo Scans')).toBeVisible({ timeout: 20_000 });
    await expect(review(page)).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(details(page)).toBeHidden();
  });

  await test.step('its settings keep their page, and Back returns to the store', async () => {
    await page.getByRole('link', { name: /^Kumo Scans/ }).click();
    await details(page).getByRole('button', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/\/extensions\/kumo/);
    await expect(page.getByRole('heading', { name: 'Kumo Scans' }).first()).toBeVisible();
    await expect(page.getByText('v1.2.0 · kumo')).toBeVisible({ timeout: 20_000 });
    await page.goBack();
    await expect(details(page)).toBeVisible();
    await page.keyboard.press('Escape');
  });

  await test.step('a server that refuses keeps the saved list, offline too', async () => {
    fixture.state.answer = 'fail';
    await page.reload();
    await expect(row(page, 'Kumo Scans')).toHaveAccessibleName(/Installed/, { timeout: 30_000 });
    await expect(page.getByText(/429|limit/i)).toHaveCount(0);
    await page.context().setOffline(true);
    await expect(page.getByTestId('store-offline')).toContainText(/list saved today at \d/);
    await shot(page, 'offline-1440');
    await openRow(page, 'Librería Tinta');
    await expect(action(page, 'Install Librería Tinta')).toBeDisabled();
    await shot(page, 'offline-details-1440');
    await page.keyboard.press('Escape');
    await openRow(page, 'Kumo Scans');
    await expect(action(page, 'Explore Kumo Scans')).toBeEnabled();
    await page.context().setOffline(false);
  });
});

test('Given no saved list, a refusal is a calm page that can try again', async ({
  page,
  noServiceWorker,
}) => {
  const fixture = await openFixtureStore(page);
  fixture.state.answer = 'fail';
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/extensions?view=list');
  await expect(page.getByRole('heading', { name: 'The store did not open' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole('link', { name: /^MangaDex/ })).toBeVisible();
  await expect(page.getByText(/429/)).toHaveCount(0);
  await shot(page, 'failed-390');
  fixture.state.answer = 'current';
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('link', { name: /^Kumo Scans/ })).toBeVisible({ timeout: 20_000 });
});

test('Given a wide window, the store fills it as a street and as a list', async ({
  page,
  noServiceWorker,
}) => {
  await openFixtureStore(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  for (const view of ['street', 'list'] as const) {
    await page.goto(view === 'list' ? '/extensions?view=list' : '/extensions');
    await isOpen(page);
    const use = await widthUse(page);
    expect.soft(use.spill, view).toBeLessThanOrEqual(0);
    expect.soft(use.blankRight, view).toBeLessThanOrEqual(56);
    // Rows stay readable even on sparse streets (DESIGN.md §6: at most 800px).
    const widths = await page
      .getByTestId('store-page')
      .locator('[data-source]')
      .evaluateAll((all) => all.map((item) => Math.round(item.getBoundingClientRect().width)));
    expect.soft(widths.length, `${view} rows`).toBeGreaterThan(0);
    expect.soft(Math.max(0, ...widths), `${view} widest row`).toBeLessThanOrEqual(800);
    await shot(page, `${view}-1920`);
  }
});

test('Given an open review, a new list never changes what the reader confirms', async ({
  page,
  noServiceWorker,
}) => {
  const fixture = await openFixtureStore(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/extensions?view=list');
  await isOpen(page);
  const refresh = await reloadWithRefreshUnderWay(page, fixture);
  const old = fixture.state.sources[0]!;
  await reviewKumo(page);
  await expect(review(page).getByRole('button', { name: 'Install' })).toBeEnabled();

  // The older release stays approved, so only the review itself can refuse it.
  await fixture.publish({
    version: '1.1.0',
    domains: ['kumo.example.org', 'images.example.org'],
  });
  const [next, ...others] = fixture.state.sources;
  const approved = [...(next!.webReleases as Json[]), ...(old.webReleases as Json[])];
  fixture.state.sources = [{ ...next, webReleases: approved }, ...others];
  await refresh.answer();

  await expect(review(page)).toContainText('The list has changed', { timeout: 20_000 });
  const facts = review(page).getByTestId('source-facts');
  await expect(facts).toContainText('kumo-1.0.0.json');
  await expect(facts).not.toContainText('images.example.org');
  await expect(review(page).getByRole('button', { name: 'Install' })).toHaveCount(0);
  await shot(page, 'review-changed-1440');

  await review(page).getByRole('button', { name: 'Review again' }).click();
  await expect(facts).toContainText('kumo-1.1.0.json');
  await expect(facts).toContainText('images.example.org');
  await expect(review(page).getByRole('button', { name: 'Install' })).toBeEnabled();
  await review(page).getByRole('button', { name: 'Install' }).click();
  await expect(review(page)).toBeHidden({ timeout: 20_000 });
  // What was installed is what was on screen: there is nothing left to update.
  await expect(action(page, 'Explore Kumo Scans')).toBeVisible();
});

test('Given a source withdrawn during its review, it says so until the reader closes it', async ({
  page,
  noServiceWorker,
}) => {
  const fixture = await openFixtureStore(page);
  await page.goto('/extensions?view=list');
  await isOpen(page);
  const refresh = await reloadWithRefreshUnderWay(page, fixture);
  await reviewKumo(page);
  await expect(review(page).getByRole('button', { name: 'Install' })).toBeEnabled();
  fixture.withdraw();
  await refresh.answer();
  await expect(page.locator('[data-source=kumo]')).toHaveCount(0, { timeout: 20_000 });
  await expect(review(page)).toContainText('Kumo Scans');
  await expect(review(page)).toContainText('not offered right now');
  await expect(review(page).getByRole('button', { name: 'Install' })).toBeDisabled();
  await shot(page, 'review-gone');
  await review(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(review(page)).toBeHidden();
  // The details of a source that left say so, and close as any other.
  await expect(details(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(details(page)).toBeHidden();
  await page.getByRole('link', { name: /^Librería Tinta/ }).click();
  await expect(details(page).getByRole('button', { name: /^Install/ })).toBeVisible();
});

test('Given a review, Back closes it first and gives the details back', async ({
  page,
  noServiceWorker,
}) => {
  await openFixtureStore(page);
  await page.goto('/library');
  await page.goto('/extensions?view=list');
  await isOpen(page);
  await page.getByRole('link', { name: /^Kumo Scans/ }).click();
  await details(page).getByRole('button', { name: 'Install Kumo Scans' }).click();
  await expect(review(page).getByRole('button', { name: 'Install' })).toBeEnabled();
  await page.goBack();
  await expect(review(page)).toBeHidden();
  await expect(details(page).getByRole('button', { name: 'Install Kumo Scans' })).toBeVisible();
  // Closing it with its own button leaves no entry behind either.
  await details(page).getByRole('button', { name: 'Install Kumo Scans' }).click();
  await review(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(details(page)).toBeVisible();
  await page.goBack();
  await expect(details(page)).toBeHidden();
  await expect(page).toHaveURL(/\/extensions(\?|$)/);

  // A reload drops an open review and keeps the details; Back closes them, then leaves the store.
  await reviewKumo(page);
  await expect(review(page).getByRole('button', { name: 'Install' })).toBeEnabled();
  await page.reload();
  await isOpen(page);
  await expect(review(page)).toBeHidden();
  await expect(details(page)).toBeVisible();
  await page.goBack();
  await expect(details(page)).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(/\/library/);
});

test('Given a source that is ahead of the list, the reader reviews it again', async ({
  page,
  noServiceWorker,
}) => {
  const fixture = await openFixtureStore(page);
  await page.goto('/extensions?view=list');
  await isOpen(page);
  const address = String(fixture.state.sources[0]!.bundleUrl);
  await fixture.publish({ version: '1.1.0' });
  const { bundleUrl, ...rest } = fixture.state.sources[0]!;
  const { body } = await page.evaluate(
    async (url) => ({ body: await (await fetch(url)).text() }),
    String(bundleUrl),
  );
  await page.route(address, (route) =>
    route.fulfill({
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body,
    }),
  );
  fixture.state.sources = [{ ...rest, bundleUrl: address }, ...fixture.state.sources.slice(1)];
  await reviewKumo(page);
  await expect(review(page)).toContainText('The list has changed', { timeout: 20_000 });
  await review(page).getByRole('button', { name: 'Review again' }).click();
  await expect(review(page).getByTestId('source-facts')).toContainText('1.1.0');
  await expect(review(page).getByRole('button', { name: 'Install' })).toBeEnabled();
});

test('Given an expired list, an installed source is still from MangaVerse', async ({
  page,
  noServiceWorker,
}) => {
  const fixture = await openFixtureStore(page);
  fixture.state.extra = { expiresAt: new Date(Date.now() + 3_600_000).toISOString() };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/extensions?view=list');
  await isOpen(page);
  await reviewKumo(page);
  await review(page).getByRole('button', { name: 'Install' }).click();
  await expect(action(page, 'Explore Kumo Scans')).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Escape');
  await expect(details(page)).toBeHidden();
  fixture.state.answer = 'fail';
  await sevenHoursLater(page);
  await page.reload();
  const kumo = page.locator('[data-source=kumo]');
  await expect(kumo).toContainText('Needs a refresh', { timeout: 30_000 });
  await expect(kumo).not.toContainText('Not from');
  await shot(page, 'expired-390');
});

test('Given a session that ended, Refresh asks the reader to sign in', async ({
  page,
  noServiceWorker,
}) => {
  await openFixtureStore(page);
  await page.goto('/extensions?view=list');
  await isOpen(page);
  await page.route('**/rest/v1/rpc/*', (route) =>
    route.fulfill({
      status: route.request().method() === 'OPTIONS' ? 204 : 403,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*, authorization',
      },
      body: JSON.stringify({ message: 'session revoked' }),
    }),
  );
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByText('Your session ended. Sign in again')).toBeVisible({
    timeout: 20_000,
  });
  await expect(page).toHaveURL(/signIn=true&redirect=.*extensions/);
  await shot(page, 'session-ended');
});

for (const [locale, option, label, tooNew] of [
  ['es', 'Spanish', 'Idioma', 'Requiere una app más nueva'],
  ['ja', 'Japanese', null, '新しいアプリが必要'],
] as const)
  test(`Given ${option}, no name or status is cut in the list`, async ({
    page,
    noServiceWorker,
  }) => {
    await openFixtureStore(page);
    await page.goto('/settings/app');
    await page.getByRole('combobox', { name: 'Language', exact: true }).click();
    await page.getByRole('option', { name: option }).click();
    if (label !== null)
      await expect(page.getByRole('combobox', { name: label, exact: true })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    for (const width of [320, 390, 834, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/extensions?view=list');
      await isOpen(page);
      await expect(store(page).getByText(tooNew).first()).toBeVisible();
      const cut = await page
        .locator('[data-source] a, [data-source] p')
        .evaluateAll((lines) =>
          lines
            .filter((line) => line.scrollWidth > line.clientWidth)
            .map((line) => line.textContent),
        );
      expect(cut, `at ${width}px`).toEqual([]);
      await expectNoSidewaysScroll(page);
      await shot(page, `${locale}-list-${width}`);
    }
  });

for (const width of [320, 390, 834]) {
  test(`Given a ${width}px screen, the store and its panels fit and never jump`, async ({
    page,
    noServiceWorker,
  }) => {
    await openFixtureStore(page);
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => {
      const shifts: number[] = [];
      Object.assign(globalThis, { storeShifts: shifts });
      new PerformanceObserver((list) => {
        for (const item of list.getEntries()) {
          const shift = item as PerformanceEntry & { value: number; hadRecentInput: boolean };
          if (!shift.hadRecentInput) shifts.push(shift.value);
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto('/extensions?view=list');
    await expect(store(page)).toHaveAttribute('data-store-state', 'open', { timeout: 30_000 });
    await expectNoSidewaysScroll(page);
    await shot(page, `list-${width}`);
    const shifts = await page.evaluate(
      () => (globalThis as unknown as { storeShifts: number[] }).storeShifts,
    );
    expect(shifts.reduce((total, value) => total + value, 0)).toBeLessThan(0.02);

    await page.getByRole('link', { name: /^Kumo Scans/ }).click();
    await expect(details(page).getByRole('button', { name: 'Install Kumo Scans' })).toBeVisible();
    await expect(details(page)).toBeInViewport({ ratio: 1 });
    await shot(page, `details-${width}`);
    await details(page).getByRole('button', { name: 'Install Kumo Scans' }).click();
    await expect(review(page).getByRole('button', { name: 'Install' })).toBeEnabled();
    await expect(review(page).getByRole('button', { name: 'Install' })).toBeInViewport({
      ratio: 1,
    });
    await shot(page, `review-${width}`);
  });
}

const dock = (page: Page) => page.getByTestId('street-dock');
const atShop = (page: Page, name: string) =>
  expect(dock(page).getByRole('heading', { name, exact: true })).toBeVisible();
const shop = (page: Page, name: RegExp) =>
  page.getByTestId('street-road').getByRole('button', { name });
/** Walks one shop on with the keyboard, as the street has no buttons for it. */
const walkOn = async (page: Page) => {
  const name = (await dock(page).getByRole('heading').textContent())!;
  await shop(page, new RegExp(`^${name}`)).press('ArrowRight');
};
const quickLook = (page: Page) => page.getByTestId('source-quick-look');

/** Every layout shift that no input explains, from the first paint on. */
async function watchShifts(page: Page) {
  await page.addInitScript(() => {
    const shifts: number[] = [];
    Object.assign(globalThis, { storeShifts: shifts });
    new PerformanceObserver((list) => {
      for (const item of list.getEntries()) {
        const shift = item as PerformanceEntry & { value: number; hadRecentInput: boolean };
        if (!shift.hadRecentInput) shifts.push(shift.value);
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  return () =>
    page.evaluate(() =>
      (globalThis as unknown as { storeShifts: number[] }).storeShifts.reduce(
        (total, value) => total + value,
        0,
      ),
    );
}

for (const width of [320, 390, 834, 1440]) {
  test(`Given a ${width}px screen, the street is walked, fits and never jumps`, async ({
    page,
    noServiceWorker,
  }) => {
    await openFixtureStore(page);
    await page.setViewportSize({ width, height: 900 });
    const shifted = await watchShifts(page);
    await page.goto('/extensions');
    await isOpen(page);
    await atShop(page, 'MangaDex');
    await expect(store(page).getByText(/^6 shops/)).toBeVisible();
    await expectNoSidewaysScroll(page);
    await shot(page, `street-${width}`);

    const top = await dock(page).evaluate((element) => element.getBoundingClientRect());
    await walkOn(page);
    await expect(dock(page).getByRole('heading', { name: 'MangaDex' })).toBeHidden();
    // The reader's own scroll, with no button.
    const road = page.getByTestId('street-road');
    await road.evaluate((element) => element.scrollTo({ left: element.scrollWidth }));
    await atShop(page, 'Volga Read');
    await expect(shop(page, /^Volga Read/)).toBeInViewport({ ratio: 0.99 });
    await shot(page, `street-end-${width}`);
    const after = await dock(page).evaluate((element) => element.getBoundingClientRect());
    expect([after.y, after.height]).toEqual([top.y, top.height]);
    await page.getByRole('button', { name: 'English 3' }).click();
    await expect(shop(page, /^MangaDex/)).toBeInViewport({ ratio: 0.9 });
    await atShop(page, 'MangaDex');
    expect(await shifted()).toBeLessThan(0.02);

    for (const button of await dock(page).getByRole('button').all()) {
      const box = await button.boundingBox();
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    }
  });
}

test('Given the street, the keyboard does all of it and Back returns to the shop', async ({
  page,
  noServiceWorker,
}) => {
  await openFixtureStore(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/extensions');
  await isOpen(page);

  await shop(page, /^MangaDex/).focus();
  await page.keyboard.press('ArrowRight');
  await expect(shop(page, /^Faro Comics/)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(shop(page, /^Kumo Scans/)).toBeFocused();
  await atShop(page, 'Kumo Scans');

  await page.keyboard.press('Space');
  await expect(quickLook(page)).toContainText('Everything about kumo.');
  await expect(shop(page, /^Kumo Scans/)).toBeInViewport({ ratio: 0.99 });
  await shot(page, 'quick-look-1440');
  await page.keyboard.press('Escape');
  await expect(quickLook(page)).toBeHidden();
  await expect(shop(page, /^Kumo Scans/)).toBeFocused();

  // A source the reader does not want leaves the store, with a way back at once and one for later.
  await page.keyboard.press('Space');
  await quickLook(page).getByRole('button', { name: 'Do not show in the store' }).click();
  await expect(shop(page, /^Kumo Scans/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(shop(page, /^Kumo Scans/)).toHaveCount(1);
  await shop(page, /^Kumo Scans/).click({ button: 'right' });
  await quickLook(page).getByRole('button', { name: 'Do not show in the store' }).click();
  await expect(page.locator('[data-source=kumo]')).toHaveCount(0);
  await page.reload();
  await isOpen(page);
  await expect(page.locator('[data-source=kumo]')).toHaveCount(0);
  await store(page).getByRole('button', { name: 'Show 1 hidden' }).click();
  await expect(page.locator('[data-source=kumo]')).toHaveCount(1);
  await shop(page, /^Kumo Scans/).focus();

  await page.keyboard.press('Enter');
  await expect(details(page)).toBeVisible();
  await expect(page).toHaveURL(/source=kumo/);
  await details(page).getByRole('button', { name: 'Install Kumo Scans' }).click();
  await expect(review(page).getByRole('button', { name: 'Install' })).toBeEnabled();
  await page.goBack();
  await expect(review(page)).toBeHidden();
  await expect(details(page)).toBeVisible();
  await page.goBack();
  await expect(details(page)).toBeHidden();
  await atShop(page, 'Kumo Scans');

  await dock(page).getByRole('button', { name: 'Install Kumo Scans' }).click();
  await expect(review(page)).toContainText('kumo-1.0.0.json');
  await review(page).getByRole('button', { name: 'Install' }).click();
  await expect(dock(page).getByRole('button', { name: 'Explore Kumo Scans' })).toBeVisible({
    timeout: 20_000,
  });
  await atShop(page, 'Kumo Scans');

  // The list follows the street, so "/" finds its search and does not leave the store.
  await expect(review(page)).toBeHidden();
  await shot(page, 'street-installed-1440');
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox', { name: 'Find a shop' })).toBeFocused();

  await page.getByRole('link', { name: 'List', exact: true }).click();
  await expect(page).toHaveURL(/view=list/);
  await expect(page.getByTestId('store-street')).toHaveCount(0);
  await shot(page, 'list-only-1440');
  await page.getByRole('link', { name: /^Volga Read/ }).click();
  await details(page).getByRole('button', { name: 'See it on the street' }).click();
  await atShop(page, 'Volga Read');
  await expect(shop(page, /^Volga Read/)).toBeInViewport({ ratio: 0.9 });
  await expect(details(page)).toBeHidden();

  // The next visit starts at the start of the same street.
  await page.reload();
  await isOpen(page);
  await atShop(page, 'Kumo Scans');
});

test.describe('on a touch phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('Given a hold, a shop is looked at; a tap opens it; buttons are big enough', async ({
    page,
    noServiceWorker,
  }) => {
    await openFixtureStore(page);
    await page.goto('/extensions');
    await isOpen(page);
    const mangadex = shop(page, /^MangaDex/);
    const box = (await mangadex.boundingBox())!;
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await expect(quickLook(page)).toBeVisible();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(quickLook(page)).toBeInViewport({ ratio: 1 });
    await expect(details(page)).toBeHidden();
    await shot(page, 'quick-look-390');
    await page.keyboard.press('Escape');
    await expect(quickLook(page)).toBeHidden();

    const sizes = await store(page)
      .getByRole('button')
      .evaluateAll((buttons) =>
        buttons.map((button) => {
          const { width, height } = button.getBoundingClientRect();
          return Math.min(width, height);
        }),
      );
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(44);

    // A real swipe walks to a neighbour and stops with it in the middle.
    // Sent move by move: on Linux, Chromium's `synthesizeScrollGesture` sends no moves at all.
    const finger = (type: 'touchStart' | 'touchMove', x: number) =>
      touch.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x, y: point.y }] });
    await finger('touchStart', 300);
    for (let x = 290; x >= 60; x -= 10) await finger('touchMove', x);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(dock(page).getByRole('heading', { name: 'MangaDex' })).toBeHidden();
    await expect
      .poll(() =>
        page.getByTestId('street-road').evaluate((road) => {
          const middle = road.clientWidth / 2;
          const gaps = [...road.querySelectorAll('[data-stop]')].map((stop) => {
            const { left, width } = stop.getBoundingClientRect();
            return Math.abs(left + width / 2 - middle);
          });
          return Math.min(...gaps);
        }),
      )
      .toBeLessThan(2);
    await shot(page, 'street-swiped-390');
    const name = await dock(page).getByRole('heading').textContent();
    await shop(page, new RegExp(`^${name}`)).tap();
    await expect(details(page)).toContainText(name!);
  });
});

/** The dock's buttons and the street jumps that the bottom bar covers, or that need a scroll. */
const hiddenByTheBar = (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector('[data-mobile-bottom-nav]')!.getBoundingClientRect().top;
    const controls = [
      ...document.querySelectorAll('[data-testid=street-dock] button'),
      ...document.querySelectorAll('nav[aria-label=Streets] :is(button, a)'),
    ];
    return controls
      .filter((control) => control.getBoundingClientRect().bottom > bar)
      .map((control) => control.getAttribute('aria-label') ?? control.textContent);
  });
/** The page itself has nothing to scroll: the street took exactly the room that was left. */
const scrollRoom = (page: Page) =>
  page.getByRole('main').evaluate((main) => main.scrollHeight - main.clientHeight);
const boxOf = (page: Page, testId: string) =>
  page.getByTestId(testId).evaluate((element) => {
    const { y, height } = element.getBoundingClientRect();
    return [Math.round(y), Math.round(height)];
  });

test.describe('on a short phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  for (const [width, height, tall] of [
    [390, 844, 480],
    [390, 664, 300],
    [360, 640, 280],
    [320, 568, 200],
  ] as const) {
    const size = `${width}x${height}`;
    test(`Given ${size}, everything a shop offers is over the bottom bar without scrolling`, async ({
      page,
      noServiceWorker,
    }) => {
      await openFixtureStore(page);
      await page.setViewportSize({ width, height });
      const shifted = await watchShifts(page);
      await page.goto('/extensions');
      await isOpen(page);
      const box = await boxOf(page, 'street-dock');
      // The street has the room that is left, not only its minimum.
      expect((await boxOf(page, 'street-road'))[1]).toBeGreaterThan(tall);
      for (const name of ['MangaDex', 'Faro Comics', 'Nube Toons', 'Volga Read']) {
        while (!(await dock(page).getByRole('heading', { name, exact: true }).isVisible())) {
          const before = await dock(page).getByRole('heading').textContent();
          await walkOn(page);
          await expect(dock(page).getByRole('heading')).not.toHaveText(before!);
        }
        expect(await hiddenByTheBar(page), name).toEqual([]);
        const cut = await dock(page)
          .locator('h2, p')
          .evaluateAll((lines) =>
            lines.filter((l) => l.scrollWidth > l.clientWidth + 1).map((l) => l.textContent),
          );
        // At 360px the street keeps its height, so the longest state may shorten the facts there.
        if (width !== 360) expect(cut, name).toEqual([]);
        expect(await boxOf(page, 'street-dock')).toEqual(box);
      }
      await expect(shop(page, /^Volga Read/)).toBeInViewport({ ratio: 0.99 });
      const drawing = await shop(page, /^Volga Read/)
        .locator('svg')
        .first()
        .evaluate((svg) => {
          const { width: across, height: up } = svg.getBoundingClientRect();
          return across / up;
        });
      expect(drawing).toBeCloseTo(350 / 440, 2);
      await expectNoSidewaysScroll(page);
      await shot(page, `short-${size}`);

      const scene = await boxOf(page, 'street-road');
      await page.context().setOffline(true);
      const notice = page.getByTestId('store-offline');
      await expect(notice).toContainText('You see the list saved today');
      expect(await boxOf(page, 'street-dock')).toEqual(box);
      expect(await boxOf(page, 'street-road')).toEqual(scene);
      expect(await hiddenByTheBar(page)).toEqual([]);
      // The whole note is read, on the narrowest phone too.
      await expectNoticeInTheClear(page);
      await shot(page, `short-${size}-offline`);
      await page.context().setOffline(false);
      expect(await shifted()).toBeLessThan(0.02);
      expect(await scrollRoom(page)).toBeLessThanOrEqual(1);
    });
  }

  for (const [width, height, kind] of [
    [390, 844, 'ios'],
    [390, 664, 'ios'],
    [360, 640, 'prompt'],
  ] as const) {
    test(`Given the ${kind} install strip at ${width}x${height}, the dock still clears the bar`, async ({
      page,
      noServiceWorker,
    }) => {
      await openFixtureStore(page);
      await page.setViewportSize({ width, height });
      if (kind === 'ios') {
        await page.addInitScript(() =>
          Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone)' }),
        );
      }
      await page.goto('/extensions');
      await isOpen(page);
      if (kind === 'prompt') {
        await page.evaluate(() => window.dispatchEvent(new Event('beforeinstallprompt')));
      }
      const strip = page.locator('[data-app-notices]').getByRole('button', { name: 'Not now' });
      await expect(strip).toBeVisible();
      await walkOn(page);
      await atShop(page, 'Faro Comics');
      expect(await hiddenByTheBar(page)).toEqual([]);
      await shot(page, `strip-${width}x${height}`);
      await strip.click();
      await expect(strip).toBeHidden();
      await expect(shop(page, /^Faro Comics/)).toBeInViewport({ ratio: 0.99 });
      await atShop(page, 'Faro Comics');
      expect(await hiddenByTheBar(page)).toEqual([]);
    });
  }
});

for (const width of [1100, 1440]) {
  test(`Given details at ${width}px, the street beside them stays usable`, async ({
    page,
    noServiceWorker,
  }) => {
    await openFixtureStore(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/library');
    await page.goto('/extensions');
    await isOpen(page);
    await shop(page, /^MangaDex/).focus();
    await page.keyboard.press('ArrowRight');
    await expect(shop(page, /^Faro Comics/)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(details(page)).toContainText('The site is moving.');
    await expect(details(page)).not.toHaveAttribute('aria-modal', 'true');
    await expect(details(page).locator(':focus')).toHaveCount(1);
    await expect(details(page)).toBeInViewport({ ratio: 1 });

    // No shop is under the panel, and the dock's buttons, which are, have their twins in it.
    const edge = (await details(page).boundingBox())!.x;
    const { x, width: across } = (await page.getByTestId('street-road').boundingBox())!;
    expect(x + across).toBeLessThanOrEqual(edge);
    await expect(dock(page).locator('[inert]').getByRole('button')).not.toHaveCount(0);
    // Header buttons covered by the docked details stay unfocusable.
    await expect(
      store(page).locator('[data-page-header] [inert]').getByRole('link', { name: 'Find a shop' }),
    ).toHaveCount(1);
    // Offline notice stops before the docked details panel instead of slipping underneath it.
    await page.context().setOffline(true);
    const offline = page.getByTestId('store-offline');
    await expect(offline).toBeVisible();
    const offlineBox = (await offline.boundingBox())!;
    expect(offlineBox.x + offlineBox.width).toBeLessThanOrEqual(edge);
    await page.context().setOffline(false);
    // Nor is anything of the narrower page cut.
    const note = store(page).getByText(/^6 shops/);
    expect(await note.evaluate((line) => line.scrollHeight - line.clientHeight)).toBeLessThan(2);
    await shot(page, `docked-details-${width}`);

    // Walking keeps them open; another shop takes their place, and Back still closes them.
    await shop(page, /^Faro Comics/).focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await atShop(page, 'Kumo Scans');
    await expect(details(page)).toContainText('Everything about kumo.');
    await shop(page, /^Kumo Scans/).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(details(page)).not.toContainText('Everything about kumo.');
    await expect(shop(page, /^Kumo Scans/)).not.toBeFocused();
    await page.keyboard.press('Space');
    await expect(quickLook(page)).toBeHidden();
    await expect(details(page)).not.toContainText('Everything about kumo.');
    await page.getByRole('link', { name: /^Kumo Scans/ }).click();
    await expect(details(page)).toContainText('Everything about kumo.');

    // A review takes the screen alone and gives the details back.
    await atShop(page, 'Kumo Scans');
    await action(page, 'Install Kumo Scans').click();
    await expect(review(page).getByRole('button', { name: 'Install' })).toBeEnabled();
    await expect(details(page)).toBeHidden();
    await page.goBack();
    await expect(review(page)).toBeHidden();
    await expect(details(page)).toContainText('Everything about kumo.');

    await page.goBack();
    await expect(details(page)).toBeHidden();
    await expect(page).toHaveURL(/\/extensions(\?|$)/);
    await expect(page).not.toHaveURL(/source=/);
    await atShop(page, 'Kumo Scans');
    await shop(page, /^Kumo Scans/).focus();
    await page.keyboard.press('Enter');
    await expect(details(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(details(page)).toBeHidden();
    await expect(shop(page, /^Kumo Scans/)).toBeFocused();

    // Escape closes them from the street too.
    await shop(page, /^Kumo Scans/).click();
    await expect(details(page)).toBeVisible();
    await shop(page, /^Kumo Scans/).focus();
    await page.keyboard.press('Escape');
    await expect(details(page)).toBeHidden();
    await page.goBack();
    await expect(page).toHaveURL(/\/library/);
  });
}

async function speak(page: Page, option: string, locale: string) {
  await page.goto('/settings/app');
  await page.getByRole('combobox', { name: 'Language', exact: true }).click();
  await page.getByRole('option', { name: option }).click();
  // Saved, not only shown: a page that opens anew speaks it.
  await expect(async () => {
    await page.waitForTimeout(500);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', locale, { timeout: 5000 });
  }).toPass({ timeout: 40_000 });
}
/** The shop in the middle of a phone's street. */
const centredShop = (page: Page) =>
  page.getByTestId('street-road').evaluate((road) => {
    const middle = road.getBoundingClientRect().left + road.clientWidth / 2;
    const gapOf = (stop: Element) => {
      const { left, width } = stop.getBoundingClientRect();
      return Math.abs(left + width / 2 - middle);
    };
    const [first] = [...road.querySelectorAll('[data-stop]')].sort((a, b) => gapOf(a) - gapOf(b));
    const name = (
      first!.querySelector('button')!.getAttribute('aria-label') ??
      first!.querySelector('button .sr-only')!.textContent!
    ).split(',')[0]!;
    return gapOf(first!) < 3 ? name : `between shops, near ${name}`;
  });

/** The offline line is in one piece, before everything else, and under the shops. */
async function expectNoticeInTheClear(page: Page) {
  const notice = page.getByTestId('store-offline');
  await expect(notice).toBeVisible();
  const faults = await notice.evaluate((note) => {
    const text = note.querySelector('span')!;
    const box = text.getBoundingClientRect();
    const found: string[] = [];
    if (box.left < 0 || box.right > innerWidth) found.push('cut at the side');
    if (box.height > 18) found.push('more than one line');
    const kerb = note.closest('[data-page-fill]')!.getBoundingClientRect().bottom - 28;
    if (box.top < kerb || box.bottom > kerb + 28) found.push('off the pavement');
    const pavement = note.parentElement!.parentElement!;
    pavement.classList.remove('pointer-events-none');
    const front = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    pavement.classList.add('pointer-events-none');
    if (front !== text) found.push('something is before it');
    return found;
  });
  expect(faults).toEqual([]);
}

/** Every sign and shop in view: signs inside the screen and before the shops, shops on the pavement. */
const streetFaults = (page: Page) =>
  page.getByTestId('street-road').evaluate((road) => {
    const faults: string[] = [];
    const view = road.getBoundingClientRect();
    if (road.scrollHeight > road.clientHeight || road.scrollTop !== 0) faults.push('road moves up');
    const middle = view.left + view.width / 2;
    const stops = [...road.querySelectorAll('[data-stop]')];
    for (const stop of stops) {
      const { bottom } = stop.getBoundingClientRect();
      // The kerb is 28px high and the shops reach just behind its line.
      const sunk = Math.round(bottom - (view.bottom - 28));
      if (sunk < 0 || sunk > 4) faults.push(`a shop is ${sunk}px under the pavement`);
    }
    const at = [...stops].sort((a, b) => {
      const gap = (stop: Element) => {
        const { left, width } = stop.getBoundingClientRect();
        return Math.abs(left + width / 2 - middle);
      };
      return gap(a) - gap(b);
    })[0]!;
    const sign = at
      .closest('ul')!
      .parentElement!.querySelector('[data-testid="street-place-sign"]')!;
    const box = sign.getBoundingClientRect();
    if (view.width < 600 && (box.left < view.left || box.right > view.right))
      faults.push(`"${sign.textContent}" is cut: ${box.left} to ${box.right} of ${view.width}`);
    const name = sign.querySelector('.truncate')!;
    if (name.scrollWidth > name.clientWidth) faults.push(`"${name.textContent}" is shortened`);
    // The sign lets clicks through, so it is asked for the drawing order only.
    const board = sign.lastElementChild as HTMLElement;
    sign.classList.remove('pointer-events-none');
    const { left, top, width, height } = board.getBoundingClientRect();
    const front = document.elementFromPoint(left + width / 2, top + height - 4);
    sign.classList.add('pointer-events-none');
    if (front === null || !sign.contains(front)) faults.push('something is before the sign');
    return faults;
  });

for (const [width, height] of [
  [320, 568],
  [320, 844],
  [375, 553],
  [390, 844],
  [1440, 844],
] as const) {
  test(`Given a ${width}x${height} street, the sign of the shop the reader is at is always whole`, async ({
    page,
    noServiceWorker,
  }) => {
    await openFixtureStore(page);
    await page.setViewportSize({ width, height });
    await page.goto('/extensions');
    await isOpen(page);
    await atShop(page, 'MangaDex');
    const signs = page.getByTestId('street-place-sign');
    await expect(signs.first()).toHaveText('English3 shops');
    if (width < 600) await expect.poll(() => centredShop(page)).toBe('MangaDex');
    await shot(page, `sign-first-${width}x${height}`);

    const title = dock(page).getByRole('heading');
    for (;;) {
      const name = (await title.textContent())!;
      // The street of the shop the dock names shows its whole sign, over the shops.
      const place = shop(page, new RegExp(`^${name}`)).locator('xpath=ancestor::ul/..');
      const sign = place.getByTestId('street-place-sign');
      await settledBox(sign);
      await expect(sign, name).toBeInViewport({ ratio: 1 });
      if (width < 600) await expect.poll(() => streetFaults(page), name).toEqual([]);
      await shot(page, `sign-${name.replaceAll(' ', '-')}-${width}x${height}`);
      if (name === 'Volga Read') break;
      await walkOn(page);
      await expect(title).not.toHaveText(name);
    }
    await page.context().setOffline(true);
    await expectNoticeInTheClear(page);
    await shot(page, `sign-offline-${width}x${height}`);
    await page.context().setOffline(false);
  });
}

for (const [option, locale] of [
  ['German', 'de'],
  ['French', 'fr'],
  ['Indonesian', 'id'],
] as const) {
  test(`Given ${option} on the smallest phone, no sign is cut and the offline line is whole`, async ({
    page,
    noServiceWorker,
  }) => {
    await openFixtureStore(page);
    await speak(page, option, locale);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/extensions');
    await isOpen(page);
    const stops = await page.getByTestId('street-road').locator('[data-stop]').count();
    for (let index = 0; index < stops; index += 1) {
      await expect.poll(() => streetFaults(page), `shop ${index}`).toEqual([]);
      await shot(page, `sign-${locale}-${index}-320x568`);
      if (index < stops - 1) await walkOn(page);
      await page.waitForTimeout(400);
    }
    await page.context().setOffline(true);
    await expectNoticeInTheClear(page);
    await shot(page, `sign-${locale}-offline-320x568`);
    await page.context().setOffline(false);
  });
}

for (const [option, locale, streets] of [
  ['German', 'de', 3],
  ['Japanese', 'ja', 3],
] as const) {
  test(`Given ${option}, the shop in the middle is the one of the dock at every step`, async ({
    page,
    noServiceWorker,
  }) => {
    await openFixtureStore(page);
    await speak(page, option, locale);
    await page.setViewportSize({ width: 390, height: 664 });
    // The reader's language arrives after the street is there, and can add a street.
    await page.goto('/extensions');
    await isOpen(page);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    // Its own street, English and the rest.
    await expect(page.getByTestId('street-road').getByRole('list')).toHaveCount(streets);
    const title = dock(page).getByRole('heading');
    const seen: string[] = [];
    while (seen.length < 6) {
      const name = (await title.textContent())!;
      await expect.poll(() => centredShop(page)).toBe(name);
      // It stays so: nothing that arrives later moves one without the other.
      await page.waitForTimeout(300);
      expect(await centredShop(page)).toBe(await title.textContent());
      seen.push(name);
      if (seen.length === 6) break;
      await walkOn(page);
      await expect(title).not.toHaveText(name);
    }
    expect(new Set(seen).size).toBe(6);
    await shot(page, `walk-${locale}-390`);
  });
}

for (const [option, locale] of [
  ['English', 'en'],
  ['German', 'de'],
  ['French', 'fr'],
] as const) {
  test(`Given ${option}, a notice and no connection, the street's header keeps every part`, async ({
    page,
    noServiceWorker,
  }) => {
    const fixture = await openFixtureStore(page);
    await page.goto('/extensions?view=list');
    await isOpen(page);
    await reviewKumo(page);
    await review(page).getByRole('button', { name: 'Install' }).click();
    await expect(action(page, 'Explore Kumo Scans')).toBeVisible({ timeout: 20_000 });
    await page.keyboard.press('Escape');
    await expect(details(page)).toBeHidden();
    await fixture.publish({ version: '1.1.0', domains: ['kumo.example.org', 'more.example.org'] });
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(row(page, 'Kumo Scans')).toHaveAccessibleName(/Update/, { timeout: 20_000 });
    if (locale !== 'en') await speak(page, option, locale);
    await page.goto('/extensions');
    await isOpen(page);
    const header = store(page).locator('[data-page-header]');
    const titleTops: Record<number, number> = {};
    for (const connection of ['online', 'offline']) {
      await page.context().setOffline(connection === 'offline');
      if (connection === 'offline') await expect(page.getByTestId('store-offline')).toBeVisible();
      for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 700 });
        await expect(header.getByRole('button')).toHaveAccessibleName(/^1 /);
        const cut = await header.evaluate((element, right) => {
          const parts = [...element.querySelectorAll('h1, p, button, a')];
          return parts
            .filter((part) => {
              const box = part.getBoundingClientRect();
              const isSpilled = part.matches('h1, p') && part.scrollWidth > part.clientWidth + 1;
              const isTall = part.matches('p') && part.scrollHeight > part.clientHeight + 1;
              return isSpilled || isTall || box.right > right || box.width < 24;
            })
            .map((part) => part.textContent);
        }, width);
        // The title stays where it is, and the note ends over the street's box.
        const [titleTop, noteEnd, streetTop] = await page.evaluate(() => {
          const boxOfPart = (selector: string) =>
            document.querySelector(selector)!.getBoundingClientRect();
          return [
            boxOfPart('[data-page-header] h1').top,
            boxOfPart('[data-page-header] p').bottom,
            boxOfPart('[data-page-fill]').top,
          ] as const;
        });
        expect(titleTop).toBe((titleTops[width] ??= titleTop));
        expect(noteEnd).toBeLessThanOrEqual(streetTop);
        await shot(page, `header-${locale}-${width}-${connection}`);
        expect(cut, `${connection} at ${width}px`).toEqual([]);
      }
    }
    await page.context().setOffline(false);
  });
}

test('Given reduced motion, the street arrives at once and the far roofs stay still', async ({
  page,
  noServiceWorker,
}) => {
  await openFixtureStore(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/extensions');
  await isOpen(page);
  const road = page.getByTestId('street-road');
  const before = await road.evaluate((element) => element.scrollLeft);
  const positions = await page
    .getByRole('button', { name: 'Others 3' })
    .evaluate((button: HTMLElement) => {
      button.click();
      const element = document.querySelector('[data-testid=street-road]')!;
      return element.scrollLeft;
    });
  expect(positions).toBeGreaterThan(before);
  await atShop(page, 'Kumo Scans');
  const moved = await store(page)
    .locator('svg[preserveAspectRatio=none]')
    .evaluateAll((layers) =>
      layers.map((layer) => new DOMMatrix(getComputedStyle(layer).transform).m41),
    );
  expect(moved).toEqual([0, 0]);
});

test('Given an add link, a known source opens in the store and any other address is left alone', async ({
  page,
  noServiceWorker,
}) => {
  await openFixtureStore(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const link = (url: string) => `/providers/add?recipe=${encodeURIComponent(url)}`;
  await page.goto(link(`${FAMILY}/kumo-1.0.0.json`));
  await expect(action(page, 'Install Kumo Scans')).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/extensions\?source=kumo/);

  const asked: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('elsewhere')) asked.push(request.url());
  });
  await page.goto(link('https://elsewhere.example.org/recipe.json'));
  await expect(page.getByRole('heading', { name: 'This shop is not in the store' })).toBeVisible({
    timeout: 30_000,
  });
  expect(asked.filter((url) => !url.includes('/providers/add'))).toEqual([]);
  await shot(page, 'link-unknown-390');

  await page.getByRole('link', { name: 'Open the store' }).click();
  await isOpen(page);
  // History occupies the fourth primary tab, while Store and Settings stay one tap away in More.
  const bar = page.locator('[data-mobile-bottom-nav]');
  await expect(bar.getByRole('link', { name: 'History' })).toBeVisible();
  await expect(bar.getByRole('link', { name: 'Store' })).toHaveCount(0);
  await expect(bar.getByRole('link', { name: 'Settings' })).toHaveCount(0);
  await shot(page, 'tab-390');
  await bar.getByRole('button', { name: 'Open navigation menu' }).click();
  const more = page.getByRole('dialog', { name: 'More' });
  await expect(more.getByRole('link', { name: 'Store' })).toHaveAttribute('aria-current', 'page');
  await more.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings/);
});
