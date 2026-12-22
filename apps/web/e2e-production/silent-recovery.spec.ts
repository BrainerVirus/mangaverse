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
import { observeLayoutShift, readShifts, sumShifts } from './loading-shift.js';
import { isMangaDexImage } from './mangadex-route.js';

/**
 * "Nothing happened" (#766): on a Spanish phone, rate limits and short outages leave no trace.
 * The fake gateway refuses a fifth request in flight to one host, as the real one does, so a
 * client that bursts fails here.
 */
test.describe.configure({ timeout: 120_000 });

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type',
};
const NOTE_ES = 'Los títulos están tardando más de lo habitual en cargar.';
const SHOTS = process.env.SILENT_RECOVERY_SHOTS;

interface SearchFixture {
  readonly data: readonly { readonly id: string; readonly attributes: object }[];
}

/** Sixteen titles with their own covers, so a rail fills and each cover is one request. */
function titles(): string {
  const base = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as SearchFixture;
  const first = base.data[0]!;
  const data = Array.from({ length: 16 }, (_, index) => ({
    ...first,
    id: `e2e0${String(index).padStart(4, '0')}-0000-4000-8000-000000000000`,
    attributes: { ...first.attributes, title: { en: `Quiet Title ${index}` } },
  }));
  return JSON.stringify({ ...base, data, total: 16 });
}

type Reply = 'ok' | 'down' | { readonly retryAfterMs: number };

interface FakeGateway {
  api: () => Reply;
  image: () => Reply;
  readonly apiTimes: number[];
  readonly imageTimes: number[];
  readonly directImages: string[];
  refused: number;
}

async function answer(route: Route, reply: Reply, body: string | Buffer, contentType: string) {
  if (reply === 'ok') {
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': contentType }, body });
  }
  const headers = { ...CORS, 'content-type': 'application/json' };
  if (reply === 'down') return route.fulfill({ status: 503, headers, body: '{}' });
  const { retryAfterMs } = reply;
  return route.fulfill({
    status: 429,
    headers,
    body: JSON.stringify({
      error: 'rate_limited',
      source: 'gateway_quota',
      scope: 'host_rate',
      retryAfterMs,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    }),
  });
}

async function fakeGateway(context: BrowserContext): Promise<FakeGateway> {
  const gateway: FakeGateway = {
    api: () => 'ok',
    image: () => 'ok',
    apiTimes: [],
    imageTimes: [],
    directImages: [],
    refused: 0,
  };
  const inFlight = new Map<string, number>();
  const body = titles();
  await context.route(
    (url) => url.hostname !== 'gateway.e2e.test' && isMangaDexImage(url),
    (route) => {
      gateway.directImages.push(route.request().url());
      return route.abort('failed');
    },
  );
  await context.route(
    (url) => url.hostname === 'gateway.e2e.test',
    async (route) => {
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: CORS });
      }
      const url = new URL(route.request().url());
      const host = new URL(url.searchParams.get('url') ?? 'http://none.test').host;
      const image = isMangaDexImage(url);
      (image ? gateway.imageTimes : gateway.apiTimes).push(Date.now());
      const active = inFlight.get(host) ?? 0;
      if (active >= 4) {
        gateway.refused += 1;
        return answer(route, { retryAfterMs: 1_000 }, '', '');
      }
      inFlight.set(host, active + 1);
      await new Promise((resolve) => setTimeout(resolve, 400));
      inFlight.set(host, (inFlight.get(host) ?? 1) - 1);
      return image
        ? answer(route, gateway.image(), TINY_JPEG, 'image/jpeg')
        : answer(route, gateway.api(), body, 'application/json');
    },
  );
  return gateway;
}

async function openPhone(
  engine: 'chromium' | 'webkit',
  chromium: Browser,
  baseURL: string | undefined,
) {
  const browser = engine === 'webkit' ? await webkit.launch() : chromium;
  const context = await browser.newContext({
    ...devices[engine === 'webkit' ? 'iPhone 14 Pro' : 'Pixel 7'],
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
    baseURL,
  });
  const page = await context.newPage();
  const gateway = await fakeGateway(context);
  await signInOnLanding(page);
  await page.goto('/onboarding');
  for (let step = 0; step < 5; step += 1) await clickContinue(page);
  await page.getByRole('button', { name: 'Open Library' }).click();
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
  // The app follows the browser's language once setup is done.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, value: ['es-ES', 'es'] });
  });
  await observeLayoutShift(page);
  // Any error surface that paints, even for one frame, is recorded.
  await page.addInitScript(() => {
    const seen: string[] = [];
    Reflect.set(globalThis, '__alerts', seen);
    const sample = () => {
      for (const node of document.querySelectorAll('[role="alert"], [data-testid$="-error"]')) {
        const text = node.textContent.trim();
        if (text !== '' && !seen.includes(text)) seen.push(text);
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  return {
    page,
    gateway,
    close: async () => {
      await context.close();
      if (engine === 'webkit') await browser.close();
    },
  };
}

const headingTops = (page: Page) =>
  page
    .locator('h2[id^="discover-section-"]')
    .evaluateAll((items) => items.map((el) => el.getBoundingClientRect().top + window.scrollY));

/** Whether a reveal (GSAP writes it as an inline transform) still offsets the sections. */
const isRevealing = (page: Page) =>
  page.locator('h2[id^="discover-section-"]').evaluateAll((items) =>
    items.some((item) => {
      for (let el = item.parentElement; el !== null; el = el.parentElement) {
        const { transform } = el.style;
        if (transform !== '' && transform !== 'none') return true;
      }
      return false;
    }),
  );

/**
 * The placeholder's place on the page, read once the page's own entry reveal has landed. Two
 * equal samples alone do not prove it: on a busy machine the reveal can sit on its first frame
 * (4px low) for longer than the gap between them.
 */
async function restingTops(page: Page): Promise<readonly number[]> {
  let last = await headingTops(page);
  await expect
    .poll(async () => {
      await page.waitForTimeout(100);
      const next = await headingTops(page);
      const still = !(await isRevealing(page)) && next.every((top, index) => top === last[index]);
      last = next;
      return still;
    })
    .toBe(true);
  return last;
}

const alerts = (page: Page) => page.evaluate(() => Reflect.get(globalThis, '__alerts') as string[]);

async function expectSamePlace(page: Page, before: readonly number[]): Promise<void> {
  const moved = (await headingTops(page)).map((top, index) => Math.abs(top - before[index]!));
  expect(moved).toHaveLength(before.length);
  expect(Math.max(...moved)).toBeLessThanOrEqual(1);
}

async function expectSettled(page: Page, before: readonly number[]): Promise<void> {
  await expect(page.locator('[data-discover-section-rail]')).toHaveCount(5, { timeout: 60_000 });
  await expect(page.getByTestId('discover-grid-skeleton')).toHaveCount(0);
  await expectSamePlace(page, before);
  // Layout-shift entries exist on Chromium only; the heading positions cover WebKit.
  const shifts = await readShifts(page);
  expect(sumShifts(shifts), JSON.stringify(shifts)).toBe(0);
  expect(await alerts(page)).toEqual([]);
}

async function shoot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const visibleCovers = (page: Page) =>
  page.locator('[data-discover-section-rail]').first().locator('img[data-cover-url]');

for (const engine of ['chromium', 'webkit'] as const) {
  test.describe(`Discover on a Spanish phone (${engine})`, () => {
    test('Given a cold load, Then nothing is refused, covers use the gateway and nothing moves', async ({
      browser,
      baseURL,
    }) => {
      const { page, gateway, close } = await openPhone(engine, browser, baseURL);
      try {
        await page.goto('/discover');
        await expect(page.getByTestId('discover-grid-skeleton')).toHaveCount(5);
        const before = await restingTops(page);
        await expectSettled(page, before);
        await expect(page.getByRole('heading', { name: 'Descubrir', level: 1 })).toBeVisible();
        await expect(visibleCovers(page).first()).toBeVisible();
        await page.waitForTimeout(1_500);
        expect(gateway.refused).toBe(0);
        expect(gateway.imageTimes.length).toBeGreaterThan(0);
        expect(gateway.directImages).toEqual([]);
        await shoot(page, `${engine}-cold-load`);
      } finally {
        await close();
      }
    });

    for (const [label, reply] of [
      ['a 429', { retryAfterMs: 4_000 }],
      ['a 503', 'down'],
    ] as const) {
      test(`Given ${label} on the first requests, Then the placeholders become titles with no error or shift`, async ({
        browser,
        baseURL,
      }) => {
        const { page, gateway, close } = await openPhone(engine, browser, baseURL);
        try {
          let failures = 5;
          gateway.api = () => (failures-- > 0 ? reply : 'ok');
          await page.goto('/discover');
          await expect(page.getByTestId('discover-grid-skeleton')).toHaveCount(5);
          const before = await restingTops(page);
          await expectSettled(page, before);
          await expect(page.getByTestId('discover-quiet-note')).toHaveCount(0);
          expect(failures).toBeLessThanOrEqual(0);
        } finally {
          await close();
        }
      });
    }

    test('Given an outage that outlives the retries, Then one calm note sits in the slot and Retry recovers', async ({
      browser,
      baseURL,
    }) => {
      const { page, gateway, close } = await openPhone(engine, browser, baseURL);
      try {
        gateway.api = () => 'down';
        await page.goto('/discover');
        await expect(page.getByTestId('discover-grid-skeleton')).toHaveCount(5);
        const before = await restingTops(page);
        const note = page.getByTestId('discover-quiet-note');
        await expect(note).toHaveText(new RegExp(NOTE_ES), { timeout: 30_000 });
        await expect(note).toHaveCount(1);
        // In the first slot, so it is on screen without scrolling.
        await expect(note).toBeInViewport({ ratio: 1 });
        await expect(page.getByTestId('discover-grid-skeleton')).toHaveCount(5);
        await expectSamePlace(page, before);
        await shoot(page, `${engine}-quiet-note`);
        // The first background attempt (15s later) runs behind the note: it never leaves the slot.
        await note.evaluate((node) => Reflect.set(globalThis, '__note', node));
        const calls = gateway.apiTimes.length;
        await expect
          .poll(() => gateway.apiTimes.length, { timeout: 30_000 })
          .toBeGreaterThan(calls);
        await page.waitForTimeout(1_000);
        expect(
          await page.evaluate(() => (Reflect.get(globalThis, '__note') as Element).isConnected),
        ).toBe(true);
        gateway.api = () => 'ok';
        await note.getByRole('button', { name: 'Reintentar' }).click();
        await expectSettled(page, before);
      } finally {
        await close();
      }
    });

    test('Given loaded titles, When a later refresh fails, Then they stay on screen', async ({
      browser,
      baseURL,
    }) => {
      const { page, gateway, close } = await openPhone(engine, browser, baseURL);
      try {
        await page.goto('/discover');
        await expect(page.locator('[data-discover-section-rail]')).toHaveCount(5, {
          timeout: 60_000,
        });
        await page.locator('a[href="/library"]:visible').first().click();
        await expect(page).toHaveURL(/\/library/);
        // The URL changes before the page does; a return before Discover unmounts refreshes nothing.
        await expect(page.locator('[data-discover-section-rail]')).toHaveCount(0);
        // Six minutes later the previews are stale, so returning refreshes them.
        await page.evaluate(() => {
          const now = Date.now.bind(Date);
          Date.now = () => now() + 6 * 60_000;
        });
        gateway.api = () => 'down';
        const calls = gateway.apiTimes.length;
        await page.locator('a[href^="/discover"]:visible').first().click();
        await expect(page).toHaveURL(/\/discover/);
        await expect
          .poll(() => gateway.apiTimes.length, { timeout: 20_000 })
          .toBeGreaterThan(calls);
        await page.waitForTimeout(8_000);
        await expect(page.locator('[data-discover-section-rail]')).toHaveCount(5);
        await expect(page.getByTestId('discover-quiet-note')).toHaveCount(0);
        expect(await alerts(page)).toEqual([]);
        await shoot(page, `${engine}-failed-refresh`);
      } finally {
        await close();
      }
    });

    test('Given a 429 pause on covers, Then queued covers wait it out and all load', async ({
      browser,
      baseURL,
    }) => {
      const { page, gateway, close } = await openPhone(engine, browser, baseURL);
      try {
        const pauseMs = 12_000;
        let pausedAt: number | undefined;
        gateway.image = () => {
          pausedAt ??= Date.now();
          const left = pausedAt + pauseMs - Date.now();
          return left > 0 ? { retryAfterMs: left } : 'ok';
        };
        await page.goto('/discover');
        await expect.poll(() => pausedAt, { timeout: 60_000 }).toBeDefined();
        await page.waitForTimeout(3_000);
        const during = gateway.imageTimes.length;
        // Only what was already in flight when the first refusal landed.
        expect(during).toBeLessThanOrEqual(4);
        await expect(visibleCovers(page)).toHaveCount(0);
        await shoot(page, `${engine}-covers-paused`);
        await page.waitForTimeout(6_000);
        expect(gateway.imageTimes.length).toBe(during);
        await expect
          .poll(() => visibleCovers(page).count(), { timeout: 30_000 })
          .toBeGreaterThanOrEqual(3);
        expect(gateway.directImages).toEqual([]);
        expect(await alerts(page)).toEqual([]);
        await shoot(page, `${engine}-covers-resumed`);
      } finally {
        await close();
      }
    });
  });
}
