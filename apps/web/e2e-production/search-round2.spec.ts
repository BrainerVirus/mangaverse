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
import {
  clickContinue,
  closeWithTimeout,
  fixturesDir,
  signInOnLanding,
  test,
  TINY_JPEG,
} from './helpers.js';
import { answerList, isMangaDexImage, routeMangaDexImages } from './mangadex-route.js';

/**
 * Search and Discover on a phone, signed in and signed out (mobile audit round 2).
 *
 * Every phone frame is sampled from document start, so a skeleton or an error rail
 * that shows for a single frame counts. Each scenario runs on Chromium (Pixel 7)
 * and on WebKit (iPhone 14 Pro with the service worker blocked, the webkit-mobile
 * project's settings), launched here because that project only matches the smoke
 * spec.
 *
 * Signed in: the build points sync at a fake host, the sign-in runs through the app
 * with a substituted verify response, MangaDex skips direct requests and the
 * fake gateway serves the recorded titles. Signed out: the account gate keeps the
 * landing and never renders Discover or Search, so no provider request can fire.
 */
test.describe.configure({ timeout: 240_000 });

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
    return { context, close: () => closeWithTimeout(context.close()) };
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
      await closeWithTimeout(context.close());
      await closeWithTimeout(browser.close(), 15_000);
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

/** MangaDex refuses every API call, like its edge does for a signed-out browser origin. */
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

/** The fake gateway serves the recorded MangaDex page for every refused API call. */
async function fakeGateway(context: BrowserContext): Promise<{ count: () => number }> {
  let count = 0;
  await context.route(
    (url) => url.hostname === GATEWAY_HOST,
    (route) => {
      const request = route.request();
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      const url = new URL(request.url());
      if (isMangaDexImage(url)) return route.fallback();
      const target = url.searchParams.get('url') ?? '';
      if (url.pathname === '/fetch' && target.startsWith('https://api.mangadex.org/')) {
        count += 1;
        return json(route, answerList(SEARCH_FIXTURE, target));
      }
      return json(route, { error: 'not_available' }, 404);
    },
  );
  return { count: () => count };
}

/** The account gate signs in from the landing, then setup finishes without a provider. */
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

/**
 * Records one signature per animation frame whenever it changes, from document start.
 * A Discover signature is the state of every section; a Search signature is what a
 * reader sees: heading count, query, skeleton, failure, pending, empty states and
 * whether the result grid is up.
 */
function sampleFrames(): void {
  const seen: string[] = [];
  Reflect.set(globalThis, '__frames', seen);
  const text = (selector: string) => document.querySelector(selector)?.textContent.trim() ?? '';
  const has = (selector: string) => document.querySelector(selector) !== null;
  // The root element, not the body: the first frames can run before the body is parsed.
  const hasText = (needle: string) => document.documentElement.textContent.includes(needle);
  const discover = () => {
    const sections = [
      ...document.querySelectorAll<HTMLElement>('section[aria-labelledby^="discover-section-"]'),
    ];
    const states = sections.map((section) => {
      const id = (section.getAttribute('aria-labelledby') ?? '').replace('discover-section-', '');
      let state = 'blank';
      if (section.querySelector('.animate-pulse') !== null) state = 'skeleton';
      if (section.querySelector('[data-testid$="-error"]') !== null) state += '+error';
      if (section.querySelector(`[data-testid="discover-section-${id}"]`) !== null) state += '+ok';
      if (section.querySelector(`[data-testid="discover-section-${id}-empty"]`) !== null) {
        state += '+empty';
      }
      return `${id}=${state.replace(/^blank\+/, '')}`;
    });
    return `discover|h1=${text('h1')}|${states.join(',')}`;
  };
  const search = () => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="search-input"]');
    const grid = document.querySelector('[data-testid="search-results-grid"]');
    return [
      'search',
      `header=${text('[data-page-header]')}`,
      `query=${input?.value ?? ''}`,
      `skeleton=${has('main .animate-pulse')}`,
      `failure=${hasText('Provider search unavailable')}`,
      `signIn=${hasText('Sign in to browse providers') || hasText('Your session ended')}`,
      `pending=${hasText('Searching providers…')}`,
      `noResults=${hasText('No matches for')}`,
      `prompt=${hasText('Search your manga')}`,
      `recent=${has('section[aria-label="Recent searches"]')}`,
      `results=${grid !== null}`,
    ].join('|');
  };
  const sample = () => {
    const path = location.pathname;
    let signature = path;
    if (path.startsWith('/discover')) signature = discover();
    else if (path.startsWith('/search')) signature = search();
    if (seen[seen.length - 1] !== signature) seen.push(signature);
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}

async function frames(page: Page): Promise<string[]> {
  const seen: unknown = await page.evaluate(() => Reflect.get(globalThis, '__frames'));
  return Array.isArray(seen) ? seen.filter((entry) => typeof entry === 'string') : [];
}

/** Parses Discover signatures into per-section state sequences (consecutive repeats collapsed). */
function sectionHistories(signatures: readonly string[]): Map<string, string[]> {
  const histories = new Map<string, string[]>();
  for (const signature of signatures) {
    if (!signature.startsWith('discover|')) continue;
    const [, , sections = ''] = signature.split('|');
    for (const entry of sections.split(',').filter(Boolean)) {
      const [id = '', state = ''] = entry.split('=');
      const history = histories.get(id) ?? [];
      if (history[history.length - 1] !== state) history.push(state);
      histories.set(id, history);
    }
  }
  return histories;
}

/** Attaches the sampled frames, so a run carries its own frame-by-frame evidence. */
async function logFrames(label: string, signatures: readonly string[]): Promise<void> {
  await test.info().attach(label, { body: signatures.join('\n'), contentType: 'text/plain' });
}

function field(signature: string, name: string): string {
  const entry = signature.split('|').find((part) => part.startsWith(`${name}=`));
  return entry?.slice(name.length + 1) ?? '';
}

/**
 * Waits until the sampler has observed the cleared Search box, then lets the
 * deferred term catch up. Without this a 15ms keystroke delay can land the next
 * term inside the same 16.7ms frame as the clear, so the blank frame is never
 * sampled and the first frames of the new term still read the old term's
 * results while it settles.
 */
async function waitForClearedSearch(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const seen = await frames(page);
        const last = seen[seen.length - 1] ?? '';
        return last.startsWith('search|') && field(last, 'query') === '';
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  await page.waitForTimeout(150);
}

/** Opens a tab through the bottom bar without a reload, so the sampled document stays the same. */
async function openTab(page: Page, name: 'Search' | 'Discover'): Promise<void> {
  await page.getByRole('link', { name, exact: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`/${name.toLowerCase()}`), { timeout: 20_000 });
}

for (const engine of ENGINES) {
  test.describe(`on a phone (${engine})`, () => {
    test(`Given a signed-in session, When Discover and Search load, Then gateway titles settle with no error rail or flapping`, async ({
      browser,
      baseURL,
    }) => {
      const { context, close } = await phoneContext(engine, browser, baseURL);
      try {
        await serveImages(context);
        await fakeSupabase(context);
        const gateway = await fakeGateway(context);
        const page = await context.newPage();
        await finishOnboarding(page);
        const direct = await refuseMangaDex(context);
        await page.addInitScript(sampleFrames);
        await page.goto('/library');
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });

        await openTab(page, 'Discover');
        await expect(page.getByTestId('discover-section-popular')).toBeVisible({
          timeout: 30_000,
        });
        await expect(page.getByTestId('discover-section-latest')).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(2_000);
        const discoverGateway = gateway.count();
        expect(discoverGateway).toBeGreaterThan(0);
        expect(direct.count()).toBe(0);

        await openTab(page, 'Search');
        const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
        await searchbox.fill('kuro');
        await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(2_000);

        const signatures = await frames(page);
        await logFrames(`signed-in ${engine}`, signatures);
        // Zero error rails in any sampled frame.
        expect(signatures.filter((signature) => signature.includes('+error'))).toEqual([]);
        expect(signatures.filter((signature) => field(signature, 'failure') === 'true')).toEqual(
          [],
        );
        // Each section goes skeleton → titles once; it never drops back.
        for (const [id, history] of sectionHistories(signatures)) {
          expect(
            history.filter((state) => state !== 'skeleton'),
            id,
            // The genre tiles need no request, so they are whole from the first frame.
          ).toEqual([id === 'genres' ? 'blank' : 'ok']);
        }
        // Results never vanish once shown for the typed query.
        const searchFrames = signatures.filter(
          (signature) => signature.startsWith('search|') && field(signature, 'query') === 'kuro',
        );
        const firstResult = searchFrames.findIndex((s) => field(s, 'results') === 'true');
        expect(firstResult).toBeGreaterThanOrEqual(0);
        expect(searchFrames.slice(firstResult).every((s) => field(s, 'results') === 'true')).toBe(
          true,
        );
        // Discover's titles came once: Search added only its own call.
        expect(direct.count()).toBe(0);
        expect(gateway.count() - discoverGateway).toBeLessThanOrEqual(2);
      } finally {
        await close();
      }
    });

    test(`Given a signed-out profile, When Discover and Search deep links load, Then the gate keeps the landing with no provider request, error card or navigation loop`, async ({
      browser,
      baseURL,
    }) => {
      const { context, close } = await phoneContext(engine, browser, baseURL);
      try {
        await serveImages(context);
        const gateway = await fakeGateway(context);
        const requests = await refuseMangaDex(context);
        const page = await context.newPage();
        await page.addInitScript(sampleFrames);
        await page.goto('/discover');

        // The gate turns the signed-out deep link away, preserving the destination.
        await expect
          .poll(() => new URL(page.url()).searchParams.get('redirect'), { timeout: 20_000 })
          .toBe('/discover');
        await expect(
          page.getByRole('heading', { level: 1, name: 'Your manga shelf, everywhere you read.' }),
        ).toBeVisible({
          timeout: 20_000,
        });
        await expect(page.getByLabel('Email')).toBeVisible({ timeout: 20_000 });
        // The gated page never renders: no provider browser, prompt or error row.
        await expect(page.getByRole('group', { name: 'Discover providers' })).toHaveCount(0);
        await expect(page.getByTestId('provider-sign-in-prompt')).toHaveCount(0);
        await expect(page.locator('[data-testid$="-error"]')).toHaveCount(0);
        await expect(
          page.getByText(/network is blocking|network or DNS may be blocking/i),
        ).toHaveCount(0);
        await page.waitForTimeout(1_000);

        let navigations = 0;
        page.on('framenavigated', (frame) => {
          if (frame === page.mainFrame()) navigations += 1;
        });
        const before = requests.count();
        const framesBefore = (await frames(page)).length;
        await page.waitForTimeout(4_000);
        expect(requests.count() - before).toBe(0);
        expect(navigations).toBe(0);
        // Idle means not one repainted frame on the landing.
        expect((await frames(page)).length).toBe(framesBefore);
        expect((await frames(page)).filter((signature) => signature.includes('+error'))).toEqual(
          [],
        );

        // The same gate holds a signed-out Search deep link, with no search surface.
        await page.goto('/search');
        await expect
          .poll(() => new URL(page.url()).searchParams.get('redirect'), { timeout: 20_000 })
          .toBe('/search');
        await expect(page.getByRole('searchbox', { name: 'Search manga' })).toHaveCount(0);
        await expect(page.getByTestId('provider-sign-in-prompt')).toHaveCount(0);
        await expect(page.getByText('Provider search unavailable')).toHaveCount(0);
        await page.waitForTimeout(1_000);
        await logFrames(`signed-out ${engine}`, await frames(page));
        navigations = 0;
        const searchBefore = requests.count();
        const searchFramesBefore = (await frames(page)).length;
        await page.waitForTimeout(4_000);
        expect(requests.count() - searchBefore).toBe(0);
        expect(navigations).toBe(0);
        expect((await frames(page)).length).toBe(searchFramesBefore);
        // Signed out never reaches the gateway or a provider.
        expect(gateway.count()).toBe(0);
      } finally {
        await close();
      }
    });

    test(`Given Search filters edited and cleared rapidly, When settling, Then results and the heading never show a stale state`, async ({
      browser,
      baseURL,
    }) => {
      const { context, close } = await phoneContext(engine, browser, baseURL);
      try {
        await serveImages(context);
        await fakeSupabase(context);
        await fakeGateway(context);
        const page = await context.newPage();
        // Provider titles need the account: the pages hold every provider read
        // until the session resolves (discover-pending-gate), so the rapid-filter
        // flow runs signed in and reaches sources through the gateway.
        await finishOnboarding(page);
        await refuseMangaDex(context);
        await page.addInitScript(sampleFrames);
        await page.goto('/search');
        const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
        await expect(searchbox).toBeVisible({ timeout: 30_000 });

        await searchbox.pressSequentially('kuro', { delay: 15 });
        await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 30_000 });
        // On a phone the filters live in the bottom sheet behind the Filters button
        // (W3.5); open it, make the rapid edit, and close it before clearing the search.
        await page.getByRole('button', { name: /Filters/ }).click();
        const language = page.getByRole('combobox', { name: 'Language', exact: true });
        await language.pressSequentially('en', { delay: 15 });
        await language.fill('');
        // Close the combobox list first: on WebKit it covers the sheet's footer button.
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: /Show \d+ results?/ }).click();
        await searchbox.fill('');
        await waitForClearedSearch(page);
        await searchbox.pressSequentially('solo', { delay: 15 });
        await searchbox.fill('');
        await waitForClearedSearch(page);
        await searchbox.pressSequentially('kuro', { delay: 15 });
        await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 30_000 });
        await searchbox.fill('');
        await expect(page.getByRole('region', { name: 'Recent searches' })).toBeVisible({
          timeout: 20_000,
        });
        await page.waitForTimeout(1_500);

        const signatures = (await frames(page)).filter((s) => s.startsWith('search|'));
        await logFrames(`rapid filters ${engine}`, signatures);
        const stale = signatures.filter((signature) => {
          const query = field(signature, 'query');
          const header = field(signature, 'header');
          const results = field(signature, 'results') === 'true';
          if (query.trim() === '') {
            // A cleared box shows no result count, no results and no result-state copy.
            return (
              /\bresults?\b/.test(header.replace('Search your library', '')) ||
              results ||
              field(signature, 'noResults') === 'true' ||
              field(signature, 'pending') === 'true'
            );
          }
          // Every query here has recorded titles: "No results" is a stale frame, and so
          // is a skeleton or the search prompt beside a typed query.
          return (
            field(signature, 'noResults') === 'true' ||
            field(signature, 'prompt') === 'true' ||
            field(signature, 'recent') === 'true' ||
            (field(signature, 'skeleton') === 'true' && results)
          );
        });
        expect(stale).toEqual([]);
        // Within one typed term the grid, once shown, stays up until the box is cleared:
        // it never drops to a zero count between keystrokes.
        let shown = false;
        const dropped = signatures.filter((signature) => {
          if (field(signature, 'query').trim() === '') {
            shown = false;
            return false;
          }
          const results = field(signature, 'results') === 'true';
          const drop = shown && !results;
          shown = shown || results;
          return drop;
        });
        expect(dropped).toEqual([]);
      } finally {
        await close();
      }
    });
  });
}
