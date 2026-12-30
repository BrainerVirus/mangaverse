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
import { clickContinue, fixturesDir, signInOnLanding, TINY_JPEG } from './helpers.js';
import { observeLayoutShift, readShifts, sumShifts } from './loading-shift.js';
import { gatewayTarget, isMangaDexImage, isMangaDexImageUrl } from './mangadex-route.js';

/** A signed-in Spanish phone in front of a gateway that can refuse or go down (#766). */

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type',
};
/** What the real gateway allows at once per host (`HOST_CONCURRENCY` in gateway/wrangler.jsonc). */
const HOST_CONCURRENCY = 8;
export const NOTE_ES = 'Los títulos están tardando más de lo habitual en cargar.';
const SHOTS = process.env.SILENT_RECOVERY_SHOTS;

interface SearchFixture {
  readonly data: readonly { readonly id: string; readonly attributes: object }[];
}

/** Sixteen titles with their own covers, so a rail fills and each cover is one request. */
function titles(name: string): string {
  const base = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as SearchFixture;
  const first = base.data[0]!;
  const data = Array.from({ length: 16 }, (_, index) => ({
    ...first,
    id: `e2e0${String(index).padStart(4, '0')}-0000-4000-8000-000000000000`,
    attributes: { ...first.attributes, title: { en: `${name} ${index}` }, status: 'completed' },
  }));
  return JSON.stringify({ ...base, data, total: 16 });
}

type Reply = 'ok' | 'down' | { readonly retryAfterMs: number };

export interface FakeGateway {
  /** The name every title from the source carries, followed by its position. */
  titles: string;
  api: () => Reply;
  image: () => Reply;
  readonly apiTimes: number[];
  readonly imageTimes: number[];
  /** The picture each entry of `imageTimes` asked for. */
  readonly imageUrls: string[];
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
    titles: 'Quiet Title',
    api: () => 'ok',
    image: () => 'ok',
    apiTimes: [],
    imageTimes: [],
    imageUrls: [],
    directImages: [],
    refused: 0,
  };
  const inFlight = new Map<string, number>();
  await context.route(
    (url) => isMangaDexImageUrl(url),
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
      const target = gatewayTarget(route.request()) || 'http://none.test';
      const { host } = new URL(target);
      const image = isMangaDexImage(route.request());
      (image ? gateway.imageTimes : gateway.apiTimes).push(Date.now());
      if (image) gateway.imageUrls.push(target);
      const active = inFlight.get(host) ?? 0;
      if (active >= HOST_CONCURRENCY) {
        gateway.refused += 1;
        return answer(route, { retryAfterMs: 1_000 }, '', '');
      }
      inFlight.set(host, active + 1);
      await new Promise((resolve) => setTimeout(resolve, 400));
      inFlight.set(host, (inFlight.get(host) ?? 1) - 1);
      return image
        ? answer(route, gateway.image(), TINY_JPEG, 'image/jpeg')
        : answer(route, gateway.api(), titles(gateway.titles), 'application/json');
    },
  );
  return gateway;
}

export async function openPhone(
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
  const [page, gateway] = await Promise.all([context.newPage(), fakeGateway(context)]);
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
    const seen = new Set<string>();
    Reflect.set(globalThis, '__alerts', seen);
    const sample = () => {
      for (const node of document.querySelectorAll('[role="alert"], [data-testid$="-error"]')) {
        const text = node.textContent.trim();
        if (text !== '') seen.add(text);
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

/**
 * Spaces the page's animation frames out, as a starved CI runner does (#820). GSAP counts a gap
 * over 500ms as 33ms, so there a 140ms reveal lasts about five frames however long they take.
 */
export async function slowFrames(page: Page, gapMs: number): Promise<void> {
  await page.addInitScript((gap) => {
    const paint = globalThis.requestAnimationFrame.bind(globalThis);
    let due = 0;
    globalThis.requestAnimationFrame = (callback) => {
      const wait = (now: number) => {
        // Every callback asked for within one gap runs in the same frame.
        if (now < due) return void paint(wait);
        setTimeout(() => (due = Math.max(due, now + gap)));
        callback(now);
      };
      return paint(wait);
    };
  }, gapMs);
}

/** How far the page is scrolled: the shell scrolls `main`, never the window. */
const scrolledBy = (page: Page) => page.locator('main').evaluate((main) => main.scrollTop);

const HEADINGS = 'h2[id^="discover-section-"]';

/** Where each section heading is on the page: as painted, and with any reveal's offset taken out. */
const headingTops = (page: Page) =>
  page.locator(HEADINGS).evaluateAll((items) => {
    const scrolled = document.querySelector('main')!.scrollTop;
    const painted = items.map((item) => item.getBoundingClientRect().top + scrolled);
    const laidOut = items.map((item, index) => {
      let offset = 0;
      // GSAP writes a reveal as an inline transform, and every reveal here is a plain translation.
      for (let el = item.parentElement; el !== null; el = el.parentElement) {
        if (el.style.transform === '') continue;
        offset += new DOMMatrixReadOnly(getComputedStyle(el).transform).m42;
      }
      return painted[index]! - offset;
    });
    return { painted, laidOut };
  });

/**
 * Waits for the page's own reveals to land, counted in the page's frames: a reveal advances per
 * frame, so on a starved machine seconds say nothing about it (#820). 300 frames are 5s at 60Hz.
 */
const revealsLanded = (page: Page) =>
  page.locator(HEADINGS).evaluateAll(async (items) => {
    const revealing = () =>
      items.some((item) => {
        for (let el = item.parentElement; el !== null; el = el.parentElement) {
          if (el.style.transform !== '' && el.style.transform !== 'none') return true;
        }
        return false;
      });
    for (let frame = 0; revealing(); frame += 1) {
      if (frame === 300) throw new Error('a reveal still offsets the headings after 300 frames');
      await new Promise(requestAnimationFrame);
    }
  });

/**
 * The placeholder's place in the layout. It is exact at any moment, so nothing waits for a reveal
 * to start or land: a busy machine can do either late (#820).
 */
export async function restingTops(page: Page): Promise<readonly number[]> {
  // Six lists and the genre tiles.
  await expect(page.locator(HEADINGS)).toHaveCount(7);
  return (await headingTops(page)).laidOut;
}

/** Waits for the placeholders closely: a quick answer replaces them between two polls. */
export async function placeholders(page: Page): Promise<void> {
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="discover-grid-skeleton"]').length === 6,
    undefined,
    { polling: 20, timeout: 30_000 },
  );
}

export const alerts = (page: Page) =>
  page.evaluate(() => [...(Reflect.get(globalThis, '__alerts') as Set<string>)]);

export async function expectSamePlace(page: Page, before: readonly number[]): Promise<void> {
  const furthest = (tops: readonly number[]) => {
    expect(tops).toHaveLength(before.length);
    return Math.max(...tops.map((top, index) => Math.abs(top - before[index]!)));
  };
  expect(
    furthest((await headingTops(page)).laidOut),
    'headings moved in the layout',
  ).toBeLessThanOrEqual(1);
  await revealsLanded(page);
  expect(
    furthest((await headingTops(page)).painted),
    'headings came to rest elsewhere',
  ).toBeLessThanOrEqual(1);
  // Every caller stays at the top, so a scroll is a jump the reader would see.
  expect(await scrolledBy(page), 'the page scrolled').toBe(0);
}

export async function expectSettled(page: Page, before: readonly number[]): Promise<void> {
  await expect(page.locator('[data-discover-section-rail]')).toHaveCount(6, { timeout: 60_000 });
  await expect(page.getByTestId('discover-grid-skeleton')).toHaveCount(0);
  await expectSamePlace(page, before);
  // Layout-shift entries exist on Chromium only; the heading positions cover WebKit.
  const shifts = await readShifts(page);
  expect(sumShifts(shifts), JSON.stringify(shifts)).toBe(0);
  expect(await alerts(page)).toEqual([]);
}

export async function shoot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}
