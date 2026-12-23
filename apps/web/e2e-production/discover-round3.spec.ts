import { readFileSync } from 'node:fs';
import {
  devices,
  expect,
  webkit,
  type Browser,
  type BrowserContext,
  type Page,
  type Route,
} from '@playwright/test';
import { clickContinue, fixturesDir, signInOnLanding, test, TINY_JPEG } from './helpers.js';
import { answerList, isMangaDexImage, routeMangaDexImages } from './mangadex-route.js';

/**
 * Discover as a storefront, round 3 (mobile audit round 2).
 *
 * Owner screenshots: a weak provider pill row and giant pink error cards with
 * Retry, Copy details and Check connection stacked. This spec proves the four
 * acceptance states on a phone, on Chromium and on WebKit (the iPhone context the
 * webkit-mobile project only gives the smoke spec, so it is launched here):
 *
 * - signed in: a segmented pill group with 44px targets, cover rails directly on
 *   the page background and the tight spacing rhythm;
 * - signed in, source down: every section keeps its placeholder under one calm
 *   note whose Retry retries every failed section, settling without a refetch
 *   loop (a failure that needs the user keeps its error, see error-surfaces);
 * - signed out: the account gate keeps the landing for Discover and Search, so
 *   no provider surface paints and no provider request fires;
 * - Search while a provider is in flight: the heading never claims 0 results.
 */
test.describe.configure({ timeout: 300_000 });

const SUPABASE_HOST = 'supabase.e2e.test';
const GATEWAY_HOST = 'gateway.e2e.test';
const EMAIL = 'reader@example.test';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};
const SEARCH_FIXTURE = readFileSync(`${fixturesDir}/search.json`, 'utf8');

type Engine = 'chromium' | 'webkit';
const ENGINES: readonly Engine[] = ['chromium', 'webkit'];

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    headers: { ...CORS, 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** A phone context on the requested engine; the caller closes it. */
async function phoneContext(
  engine: Engine,
  chromium: Browser,
  baseURL: string | undefined,
): Promise<{ context: BrowserContext; close: () => Promise<void> }> {
  if (engine === 'chromium') {
    const context = await chromium.newContext({ ...devices['Pixel 7'], baseURL });
    return { context, close: () => context.close() };
  }
  const browser = await webkit.launch();
  const context = await browser.newContext({
    ...devices['iPhone 14 Pro'],
    serviceWorkers: 'block',
    baseURL,
  });
  return {
    context,
    close: async () => {
      await context.close();
      await browser.close();
    },
  };
}

/** Images never leave the machine; no scenario asserts on cover bytes. */
async function serveImages(context: BrowserContext): Promise<void> {
  await Promise.all(
    (['covers', 'pages'] as const).map((kind) =>
      routeMangaDexImages(context, kind, (route) =>
        route.fulfill({
          status: 200,
          headers: { 'access-control-allow-origin': '*', 'content-type': 'image/jpeg' },
          body: TINY_JPEG,
        }),
      ),
    ),
  );
}

async function refuseMangaDex(context: BrowserContext): Promise<{ count: () => number }> {
  let count = 0;
  await context.route('**/api.mangadex.org/**', (route) => {
    count += 1;
    return json(route, { result: 'error' }, 403);
  });
  return { count: () => count };
}

/** The minimal fake sync host for the app's own sign-in flow. */
async function fakeSupabase(context: BrowserContext): Promise<void> {
  await context.route(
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

interface GatewayOptions {
  /** Status the gateway answers for an approved MangaDex target. */
  status?: number;
  /** Hold the answer, so a search can be sampled while it is in flight. */
  delayMs?: number;
}

/** The fake gateway serves (or refuses) the recorded MangaDex page for each call. */
async function fakeGateway(
  context: BrowserContext,
  options: GatewayOptions = {},
): Promise<{ count: () => number }> {
  let count = 0;
  await context.route(
    (url) => url.hostname === GATEWAY_HOST,
    async (route) => {
      const request = route.request();
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      const url = new URL(request.url());
      if (isMangaDexImage(url)) return route.fallback();
      const target = url.searchParams.get('url') ?? '';
      if (url.pathname !== '/fetch' || !target.startsWith('https://api.mangadex.org/')) {
        return json(route, { error: 'not_available' }, 404);
      }
      count += 1;
      if (options.delayMs !== undefined) {
        await new Promise((resolve) => setTimeout(resolve, options.delayMs));
      }
      if (options.status !== undefined && options.status >= 400) {
        return json(route, { error: 'gateway_failure' }, options.status);
      }
      return json(route, answerList(SEARCH_FIXTURE, target));
    },
  );
  return { count: () => count };
}

/**
 * The account gate signs a web visitor in from the landing, then setup finishes
 * without a provider. Every signed-in scenario starts here.
 */
async function finishOnboarding(page: Page): Promise<void> {
  await signInOnLanding(page);
  await page.goto('/onboarding');
  await clickContinue(page);
  await clickContinue(page);
  await clickContinue(page);
  await clickContinue(page);
  await clickContinue(page);
  await page.getByRole('button', { name: 'Open Library' }).click();
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
}

/** Records Search's heading and result state per animation frame, from document start. */
function sampleSearchFrames(): void {
  const seen: string[] = [];
  Reflect.set(globalThis, '__searchFrames', seen);
  const text = (selector: string) => document.querySelector(selector)?.textContent.trim() ?? '';
  const sample = () => {
    if (location.pathname.startsWith('/search')) {
      const input = document.querySelector<HTMLInputElement>('[data-testid="search-input"]');
      const signature = [
        'search',
        `header=${text('[data-page-header]')}`,
        `query=${input?.value ?? ''}`,
        `grid=${document.querySelector('[data-testid="search-results-grid"]') !== null}`,
        `pending=${document.documentElement.textContent.includes('Searching providers…')}`,
      ].join('|');
      if (seen[seen.length - 1] !== signature) seen.push(signature);
    }
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}

async function searchFrames(page: Page): Promise<string[]> {
  const seen: unknown = await page.evaluate(() => Reflect.get(globalThis, '__searchFrames'));
  return Array.isArray(seen) ? seen.filter((entry) => typeof entry === 'string') : [];
}

function field(signature: string, name: string): string {
  const entry = signature.split('|').find((part) => part.startsWith(`${name}=`));
  return entry?.slice(name.length + 1) ?? '';
}

/**
 * Records one Discover signature per animation frame, from the moment it is
 * installed (it runs in the page, so a client-side navigation keeps sampling the
 * same document). The prompt, the provider tab strip and any section are the
 * three surfaces the account gate must order: no provider content before the
 * session resolves, and no prompt after a sign-in.
 */
function sampleDiscoverGateFrames(): void {
  const seen: string[] = [];
  Reflect.set(globalThis, '__discoverGateFrames', seen);
  const has = (selector: string) => document.querySelector(selector) !== null;
  const sample = () => {
    if (location.pathname.startsWith('/discover')) {
      const signature = [
        'discover',
        `prompt=${has('[data-testid="provider-sign-in-prompt"]')}`,
        `tabs=${has('[role="tablist"][aria-label="Discover providers"]')}`,
        `sections=${document.querySelectorAll('section[aria-labelledby^="discover-section-"]').length}`,
        `loading=${has('[data-discover-loading]')}`,
      ].join('|');
      if (seen[seen.length - 1] !== signature) seen.push(signature);
    }
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}

async function discoverGateFrames(page: Page): Promise<string[]> {
  const seen: unknown = await page.evaluate(() => Reflect.get(globalThis, '__discoverGateFrames'));
  return Array.isArray(seen) ? seen.filter((entry) => typeof entry === 'string') : [];
}

/** The provider rows are section headings over horizontal cover rails, directly on the page. */
async function expectCoverRails(page: Page): Promise<void> {
  // The genre tiles are links, not titles.
  const sections = page.locator(
    'section[aria-labelledby^="discover-section-"]:not([aria-labelledby$="-genres"])',
  );
  await expect(sections.first()).toBeVisible({ timeout: 30_000 });
  const count = await sections.count();
  expect(count).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    const section = sections.nth(index);
    // No error card or alert wrapper around a healthy rail.
    await expect(section.locator('[data-alert]')).toHaveCount(0);
    const rail = section.locator('[data-testid^="discover-section-"][data-discover-section-rail]');
    await expect(rail.first()).toBeVisible();
    // On a phone the news, chart and wall have their own shapes (discover-rhythm.spec.ts).
    const shape = await rail
      .first()
      .locator('[data-manga-card]')
      .first()
      .getAttribute('data-density');
    if (shape !== 'rail') continue;
    await expect(rail.first().locator('[data-rail-viewport]')).toHaveClass(/overflow-x-auto/);
  }
  // The rails sit on the page background: the stack is not inside a Card.
  await expect(sections.first().locator('xpath=ancestor::*[@data-slot="card"]')).toHaveCount(0);
  // Tight token rhythm: the section stack's gap stays at the small end of the scale.
  const gap = await sections.first().evaluate((element) => {
    const parent = element.parentElement;
    if (parent === null) return Number.POSITIVE_INFINITY;
    return Number.parseFloat(getComputedStyle(parent).rowGap);
  });
  expect(gap).toBeLessThanOrEqual(24);
}

for (const engine of ENGINES) {
  test.describe(`Discover storefront on a phone (${engine})`, () => {
    test('Given a signed-in session, When Discover loads, Then the provider control is a segmented pill group with 44px targets and the sections are horizontal cover rails', async ({
      browser,
      baseURL,
    }) => {
      const { context, close } = await phoneContext(engine, browser, baseURL);
      try {
        await serveImages(context);
        await fakeSupabase(context);
        await fakeGateway(context);
        const page = await context.newPage();
        await finishOnboarding(page);
        await refuseMangaDex(context);
        await page.goto('/discover');

        const list = page.getByRole('tablist', { name: 'Discover providers' });
        await expect(list).toBeVisible({ timeout: 30_000 });
        const options = list.getByRole('tab');
        const optionCount = await options.count();
        expect(optionCount).toBeGreaterThan(0);
        // A clear selected state, exposed to assistive tech.
        await expect(options.first()).toHaveAttribute('aria-selected', 'true');
        // >= 44px touch targets on a coarse pointer. Compare rounded: CI
        // containers measure a 44px target as 43.99999 (sub-pixel epsilon).
        const heights = await options.evaluateAll((elements) =>
          elements.map((element) => element.getBoundingClientRect().height),
        );
        for (const height of heights) expect(Math.round(height)).toBeGreaterThanOrEqual(44);

        await expectCoverRails(page);

        // The Spotlight leads the rails (first Trending item), and every section rail is
        // one horizontal row of cover cards that scrolls sideways.
        await expect(page.getByTestId('discover-spotlight')).toBeVisible();
        const firstSection = page.locator('section[aria-labelledby="discover-section-trending"]');
        const railShape = await firstSection
          .locator('[data-testid^="discover-section-"][data-discover-section-rail]')
          .first()
          .evaluate((rail) => {
            const section = rail.closest('section');
            const focusables = section
              ? Array.from(section.querySelectorAll<HTMLElement>('button:not([disabled])')).filter(
                  (el) => el.tabIndex >= 0 && el.getBoundingClientRect().width > 0,
                )
              : [];
            const cardFaces = focusables.filter((el) =>
              el.querySelector('[data-manga-card-title]'),
            );
            cardFaces[0]?.focus();
            const items = Array.from(
              rail.querySelectorAll<HTMLElement>('[data-slot="rail-item"]'),
            ).filter((item) => item.getBoundingClientRect().width > 0);
            const rows = new Set(items.map((item) => Math.round(item.getBoundingClientRect().top)));
            return {
              rows: rows.size,
              itemCount: items.length,
              cardFaceCount: cardFaces.length,
              focusLandsInSection: section?.contains(document.activeElement) ?? false,
              focusLandsOnCard: cardFaces[0]?.contains(document.activeElement) ?? false,
            };
          });
        expect(railShape.rows).toBe(1);
        expect(railShape.itemCount).toBeGreaterThan(0);
        expect(railShape.cardFaceCount).toBeGreaterThan(0);
        expect(railShape.focusLandsInSection).toBe(true);
        expect(railShape.focusLandsOnCard).toBe(true);

        const fit = await page.evaluate(() => {
          const sections = Array.from(
            document.querySelectorAll<HTMLElement>('section[aria-labelledby^="discover-section-"]'),
          );
          const rects = sections.map((section) => section.getBoundingClientRect());
          return {
            sectionCount: sections.length,
            sectionHeightsPx: rects.map((rect) => Math.round(rect.height)),
            spanPx: Math.round(
              Math.max(...rects.map((rect) => rect.bottom + window.scrollY)) -
                Math.min(...rects.map((rect) => rect.top + window.scrollY)),
            ),
            viewportHeightPx: window.innerHeight,
          };
        });
        await test.info().attach('discover-fit', {
          body: JSON.stringify(fit, null, 2),
          contentType: 'application/json',
        });
        // One row of 2:3 covers on a phone measures well under 520px with the section chrome;
        // the bound guards against rows collapsing or leaking into extra blank rows.
        for (const height of fit.sectionHeightsPx) expect(height).toBeLessThan(520);

        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow).toBeLessThanOrEqual(1);
      } finally {
        await close();
      }
    });

    test('Given every section fails, When Discover settles, Then the placeholders stay under one note and Retry retries all failures', async ({
      browser,
      baseURL,
    }) => {
      const { context, close } = await phoneContext(engine, browser, baseURL);
      try {
        await serveImages(context);
        await fakeSupabase(context);
        const gateway = await fakeGateway(context, { status: 502 });
        const direct = await refuseMangaDex(context);
        const page = await context.newPage();
        await finishOnboarding(page);
        await page.goto('/discover');

        const note = page.getByTestId('discover-quiet-note');
        await expect(note).toBeVisible({
          timeout: 30_000,
        });
        await expect(note).toHaveCount(1);
        await expect(page.locator('[data-testid$="-error"]')).toHaveCount(0);
        await expect(page.getByTestId('discover-grid-skeleton')).toHaveCount(6);
        await expect(note.getByRole('button', { name: 'Retry' })).toBeVisible();

        await page.waitForTimeout(1_000);
        const gatewayBefore = gateway.count();
        const directBefore = direct.count();
        await page.waitForTimeout(3_000);
        // Settled: no refetch loop, no repaint churn.
        expect(gateway.count() - gatewayBefore).toBe(0);
        expect(direct.count() - directBefore).toBe(0);

        // Retry retries every failed section (the gateway is hit again).
        await note.getByRole('button', { name: 'Retry' }).click();
        await expect
          .poll(() => gateway.count() + direct.count(), { timeout: 15_000 })
          .toBeGreaterThan(gatewayBefore + directBefore);
        await expect(page.getByText(/network is blocking/i)).toHaveCount(0);
      } finally {
        await close();
      }
    });

    test('Given a signed-out profile, When Discover and Search deep links load, Then the account gate keeps the landing and no provider surface or request appears', async ({
      browser,
      baseURL,
    }) => {
      const { context, close } = await phoneContext(engine, browser, baseURL);
      try {
        await serveImages(context);
        const gateway = await fakeGateway(context);
        const direct = await refuseMangaDex(context);
        const page = await context.newPage();
        await page.addInitScript(sampleDiscoverGateFrames);
        await page.goto('/discover');

        // The gate turns the signed-out deep link away, preserving the destination.
        await expect
          .poll(() => new URL(page.url()).searchParams.get('redirect'), { timeout: 20_000 })
          .toBe('/discover');
        await expect(page).toHaveURL(/\/\?signIn=true/);
        await expect(
          page.getByRole('heading', { level: 1, name: 'Your manga shelf, everywhere you read.' }),
        ).toBeVisible({
          timeout: 20_000,
        });
        await expect(page.getByLabel('Email')).toBeVisible({ timeout: 20_000 });
        // No gated Discover surface paints: no tab strip, prompt or error row.
        await expect(page.getByRole('tablist', { name: 'Discover providers' })).toHaveCount(0);
        await expect(page.getByTestId('provider-sign-in-prompt')).toHaveCount(0);
        await expect(page.locator('[data-testid$="-error"]')).toHaveCount(0);
        await expect(
          page.getByText(/network is blocking|network or DNS may be blocking/i),
        ).toHaveCount(0);

        // Even the frames sampled under the requested path show no provider surface.
        await page.waitForTimeout(500);
        const gateFrames = await discoverGateFrames(page);
        await test.info().attach(`discover gate ${engine}`, {
          body: gateFrames.join('\n'),
          contentType: 'text/plain',
        });
        expect(gateFrames.filter((frame) => field(frame, 'tabs') === 'true')).toEqual([]);
        expect(gateFrames.filter((frame) => field(frame, 'sections') !== '0')).toEqual([]);
        expect(gateFrames.filter((frame) => field(frame, 'prompt') === 'true')).toEqual([]);
        expect(direct.count()).toBe(0);
        expect(gateway.count()).toBe(0);

        // The same gate holds a signed-out Search deep link; it never renders a search surface.
        await page.goto('/search');
        await expect
          .poll(() => new URL(page.url()).searchParams.get('redirect'), { timeout: 20_000 })
          .toBe('/search');
        await expect(page.getByRole('searchbox', { name: 'Search manga' })).toHaveCount(0);
        await expect(page.getByTestId('provider-sign-in-prompt')).toHaveCount(0);
        await expect(page.getByText('Provider search unavailable')).toHaveCount(0);
        await expect(page.getByText('0 results')).toHaveCount(0);
        await page.waitForTimeout(1_000);
        expect(direct.count()).toBe(0);
        expect(gateway.count()).toBe(0);
      } finally {
        await close();
      }
    });

    test('Given a sign-in that just completed, When Discover opens, Then the prompt never paints and the storefront resolves', async ({
      browser,
      baseURL,
    }) => {
      const { context, close } = await phoneContext(engine, browser, baseURL);
      try {
        await serveImages(context);
        await fakeSupabase(context);
        const gateway = await fakeGateway(context);
        await refuseMangaDex(context);
        const page = await context.newPage();
        // Same tab, same document: setup signed in through the landing, so the
        // session signal has already announced the account before this navigation.
        await finishOnboarding(page);
        await page.evaluate(sampleDiscoverGateFrames);
        await page.getByRole('link', { name: 'Discover', exact: true }).first().click();
        await expect(page).toHaveURL(/\/discover/, { timeout: 20_000 });

        const list = page.getByRole('tablist', { name: 'Discover providers' });
        await expect(list).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId('discover-section-popular')).toBeVisible({
          timeout: 30_000,
        });
        await page.waitForTimeout(500);

        const frames = await discoverGateFrames(page);
        await test.info().attach(`sign-in then discover ${engine}`, {
          body: frames.join('\n'),
          contentType: 'text/plain',
        });
        expect(frames.length).toBeGreaterThan(0);
        // The cached signed-out answer was never read again: the prompt is absent.
        expect(frames.filter((frame) => field(frame, 'prompt') === 'true')).toEqual([]);
        expect(frames.some((frame) => field(frame, 'tabs') === 'true')).toBe(true);
        // Until the session resolved, the frame held a skeleton and nothing else.
        const firstTabs = frames.findIndex((frame) => field(frame, 'tabs') === 'true');
        const pending = frames.slice(0, firstTabs);
        expect(pending.filter((frame) => field(frame, 'sections') !== '0')).toEqual([]);
        expect(pending.filter((frame) => field(frame, 'prompt') === 'true')).toEqual([]);
        expect(gateway.count()).toBeGreaterThan(0);
      } finally {
        await close();
      }
    });

    test('Given a sign-out, When an in-app navigation reaches Discover, Then the loader fires no provider request and the gate returns to the landing', async ({
      browser,
      baseURL,
    }) => {
      const { context, close } = await phoneContext(engine, browser, baseURL);
      try {
        await serveImages(context);
        await fakeSupabase(context);
        const gateway = await fakeGateway(context);
        const direct = await refuseMangaDex(context);
        const page = await context.newPage();
        // Sign in and finish setup without ever opening Discover, so no provider
        // read is cached when the signed-out navigation below runs.
        await finishOnboarding(page);
        await page.goto('/settings/app');
        await page.getByRole('button', { name: 'Sign out' }).click();
        await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe('/');
        await expect(
          page.getByRole('heading', { level: 1, name: 'Your manga shelf, everywhere you read.' }),
        ).toBeVisible({
          timeout: 20_000,
        });
        await page.waitForTimeout(1_000);
        const directBefore = direct.count();
        const gatewayBefore = gateway.count();

        // The app's router is still mounted: push a client-side Discover entry
        // exactly as an in-app tab switch would. Only the route loader can read
        // providers for it, and the gate must turn it away to the landing.
        await page.evaluate(() => {
          window.history.pushState({}, '', '/discover');
          window.dispatchEvent(new PopStateEvent('popstate'));
        });
        await expect
          .poll(() => new URL(page.url()).searchParams.get('redirect'), { timeout: 20_000 })
          .toBe('/discover');
        await page.waitForTimeout(1_500);
        expect(direct.count()).toBe(directBefore);
        expect(gateway.count()).toBe(gatewayBefore);
      } finally {
        await close();
      }
    });

    test('Given a signed-in session and a slow provider, When a search is in flight, Then the heading never claims 0 results', async ({
      browser,
      baseURL,
    }) => {
      const { context, close } = await phoneContext(engine, browser, baseURL);
      try {
        await serveImages(context);
        await fakeSupabase(context);
        await fakeGateway(context, { delayMs: 700 });
        await refuseMangaDex(context);
        const page = await context.newPage();
        await finishOnboarding(page);
        await page.addInitScript(sampleSearchFrames);
        await page.goto('/search');
        const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
        await expect(searchbox).toBeVisible({ timeout: 30_000 });
        await searchbox.fill('kuro');
        await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(500);

        const frames = await searchFrames(page);
        await test.info().attach(`search-count ${engine}`, {
          body: frames.join('\n'),
          contentType: 'text/plain',
        });
        const typed = frames.filter((frame) => field(frame, 'query') === 'kuro');
        expect(typed.length).toBeGreaterThan(0);
        // Never "0 results" while providers are still answering.
        expect(typed.filter((frame) => /\b0 results?\b/.test(field(frame, 'header')))).toEqual([]);
        // The in-flight frame really was sampled, and the settled heading owns the count.
        expect(typed.some((frame) => field(frame, 'pending') === 'true')).toBe(true);
        await expect(page.getByText('1 result')).toBeVisible();
      } finally {
        await close();
      }
    });
  });
}

/** 390px light and dark captures for the REPORT, from the same signed-in storefront. */
test('Given a signed-in session at 390px, Then Discover and Search are captured in both themes', async ({
  browser,
  baseURL,
}, testInfo) => {
  const context = await browser.newContext({
    ...devices['Pixel 7'],
    viewport: { width: 390, height: 844 },
    baseURL,
  });
  try {
    await serveImages(context);
    await fakeSupabase(context);
    await fakeGateway(context);
    await refuseMangaDex(context);
    const page = await context.newPage();
    await finishOnboarding(page);

    await page.goto('/discover');
    await expect(page.getByTestId('discover-section-popular')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: testInfo.outputPath('discover-390-light.png') });

    await page.goto('/search');
    await page.getByRole('searchbox', { name: 'Search manga' }).fill('kuro');
    await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: testInfo.outputPath('search-390-light.png') });

    await page.goto('/theme');
    await page
      .getByRole('radiogroup', { name: 'Color mode' })
      .getByRole('radio', { name: 'Dark', exact: true })
      .click();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);

    await page.goto('/discover');
    await expect(page.getByTestId('discover-section-popular')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: testInfo.outputPath('discover-390-dark.png') });

    await page.goto('/search');
    await page.getByRole('searchbox', { name: 'Search manga' }).fill('kuro');
    await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: testInfo.outputPath('search-390-dark.png') });
  } finally {
    await context.close();
  }
});
