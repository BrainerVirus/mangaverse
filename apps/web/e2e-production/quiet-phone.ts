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
import { isMangaDexImage } from './mangadex-route.js';

/** A signed-in Spanish phone in front of a gateway that can refuse or go down (#766). */

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type',
};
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
    attributes: { ...first.attributes, title: { en: `${name} ${index}` } },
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
    directImages: [],
    refused: 0,
  };
  const inFlight = new Map<string, number>();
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

/** How far the page is scrolled: the shell scrolls `main`, never the window. */
const scrolledBy = (page: Page) => page.locator('main').evaluate((main) => main.scrollTop);

/** Where each section heading is laid out, wherever the page is scrolled. */
const headingTops = (page: Page) =>
  page.locator('h2[id^="discover-section-"]').evaluateAll((items) => {
    const scrolled = document.querySelector('main')!.scrollTop;
    return items.map((el) => el.getBoundingClientRect().top + scrolled);
  });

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
export async function restingTops(page: Page): Promise<readonly number[]> {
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

export const alerts = (page: Page) =>
  page.evaluate(() => [...(Reflect.get(globalThis, '__alerts') as Set<string>)]);

export async function expectSamePlace(page: Page, before: readonly number[]): Promise<void> {
  const moved = (await headingTops(page)).map((top, index) => Math.abs(top - before[index]!));
  expect(moved).toHaveLength(before.length);
  expect(Math.max(...moved), 'headings moved in the layout').toBeLessThanOrEqual(1);
  // Every caller stays at the top, so a scroll is a jump the reader would see.
  expect(await scrolledBy(page), 'the page scrolled').toBe(0);
}

export async function expectSettled(page: Page, before: readonly number[]): Promise<void> {
  await expect(page.locator('[data-discover-section-rail]')).toHaveCount(5, { timeout: 60_000 });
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
