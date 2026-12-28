import { expect, type Page } from '@playwright/test';
import { test } from './helpers.js';
import {
  alerts,
  expectSettled,
  NOTE_ES,
  openPhone,
  restingTops,
  shoot,
  type FakeGateway,
} from './quiet-phone.js';
import { readShifts, sumShifts } from './loading-shift.js';

/**
 * Results kept on the device (#766): a reload shows the last titles at once, and a source that
 * refuses or is down changes nothing on screen for 24 hours.
 */
test.describe.configure({ timeout: 150_000 });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DB = 'mangaverse-saved-results';

/** Records each first title the page shows, from its first frame. */
async function watchFirstPaint(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    Reflect.set(globalThis, '__titles', seen);
    const sample = () => {
      const rail = document.querySelector('[data-discover-section-rail]');
      const title = /(?:Quiet|Newer) Title 0/.exec(rail?.textContent ?? '')?.[0];
      if (title !== undefined && seen.at(-1) !== title) seen.push(title);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

const rails = (page: Page) => page.locator('[data-discover-section-rail]');

async function loadDiscover(page: Page): Promise<void> {
  await page.goto('/discover');
  await expect(rails(page)).toHaveCount(6, { timeout: 60_000 });
  await expect.poll(() => savedKeys(page)).toHaveLength(6);
}

/** The saved rows' keys, straight from the browser's own database. */
function savedKeys(page: Page): Promise<string[]> {
  return page.evaluate(
    (name) =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onerror = () => reject(open.error ?? new Error('open'));
        open.onsuccess = () => {
          const db = open.result;
          const keys = db.transaction('results').objectStore('results').getAllKeys();
          keys.onerror = () => reject(keys.error ?? new Error('keys'));
          keys.onsuccess = () => {
            db.close();
            resolve(keys.result.map(String));
          };
        };
      }),
    DB,
  );
}

/**
 * Dates every saved row `ageMs` earlier, damages it, or adds 140 more. The rows are aged rather
 * than the page's clock moved, which would expire the session too.
 */
function editSaved(page: Page, edit: 'corrupt' | 'flood' | { ageMs: number }): Promise<void> {
  return page.evaluate(
    ([name, action]) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onerror = () => reject(open.error ?? new Error('open'));
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('results', 'readwrite');
          const store = tx.objectStore('results');
          const rows = store.getAll();
          rows.onsuccess = () => {
            for (const row of rows.result as Record<string, unknown>[]) {
              if (typeof action === 'object') {
                store.put({ ...row, savedAt: Number(row['savedAt']) - action.ageMs });
              }
              if (action === 'corrupt') store.put({ ...row, payload: '{"results":[' });
            }
            if (action === 'flood') {
              const row = rows.result[0] as Record<string, unknown>;
              for (let index = 0; index < 140; index += 1) {
                store.put({ ...row, key: `flood-${index}`, savedAt: Date.now() - 1_000 - index });
              }
            }
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => reject(tx.error ?? new Error('edit'));
        };
      }),
    [DB, edit] as const,
  );
}

async function expectAsked(gateway: FakeGateway, before: number): Promise<void> {
  await expect.poll(() => gateway.apiTimes.length, { timeout: 30_000 }).toBeGreaterThan(before);
}

for (const engine of ['chromium', 'webkit'] as const) {
  test.describe(`Saved results on a Spanish phone (${engine})`, () => {
    for (const [label, reply] of [
      ['429', { retryAfterMs: 60_000 }],
      ['503', 'down'],
    ] as const) {
      test(`Given titles from 23 hours ago and a ${label}, When Discover reloads, Then they show at once and nothing moves`, async ({
        browser,
        baseURL,
      }) => {
        const { page, gateway, close } = await openPhone(engine, browser, baseURL);
        try {
          await loadDiscover(page);
          await editSaved(page, { ageMs: 23 * HOUR });
          gateway.api = () => reply;
          const calls = gateway.apiTimes.length;
          await page.reload();
          // Sooner than any answer could arrive: the fake source takes 400ms per request.
          await expect(rails(page)).toHaveCount(6, { timeout: 15_000 });
          const before = await restingTops(page);
          await expect(page.getByText('Quiet Title 0').first()).toBeVisible();
          await shoot(page, `saved-${engine}-${label}-reload`);
          await expectAsked(gateway, calls);
          // Past both silent retries of a refused refresh.
          await page.waitForTimeout(8_000);
          await expectSettled(page, before);
          await expect(page.getByTestId('discover-quiet-note')).toHaveCount(0);
          await expect(page.getByText('Quiet Title 0').first()).toBeVisible();
          await shoot(page, `saved-${engine}-${label}-settled`);
        } finally {
          await close();
        }
      });
    }

    test('Given titles older than 24 hours and an outage, Then the placeholders and the calm note return, and Retry recovers', async ({
      browser,
      baseURL,
    }) => {
      const { page, gateway, close } = await openPhone(engine, browser, baseURL);
      try {
        await loadDiscover(page);
        await editSaved(page, { ageMs: 24 * HOUR + MINUTE });
        gateway.api = () => 'down';
        await page.reload();
        await expect(page.getByTestId('discover-grid-skeleton')).toHaveCount(6);
        const before = await restingTops(page);
        const note = page.getByTestId('discover-quiet-note');
        await expect(note).toHaveText(new RegExp(NOTE_ES), { timeout: 30_000 });
        await expect(note).toHaveCount(1);
        await expect(page.getByText('Quiet Title 0')).toHaveCount(0);
        expect(await savedKeys(page)).toEqual([]);
        await shoot(page, `saved-${engine}-expired`);
        gateway.api = () => 'ok';
        await note.getByRole('button', { name: 'Reintentar' }).click();
        await expectSettled(page, before);
      } finally {
        await close();
      }
    });

    test('Given stale titles and a healthy source, Then the saved ones paint first and the new ones replace them in place', async ({
      browser,
      baseURL,
    }) => {
      const { page, gateway, close } = await openPhone(engine, browser, baseURL);
      try {
        await loadDiscover(page);
        await editSaved(page, { ageMs: 10 * MINUTE });
        await watchFirstPaint(page);
        gateway.titles = 'Newer Title';
        await page.reload();
        await expect(rails(page)).toHaveCount(6, { timeout: 15_000 });
        const before = await restingTops(page);
        await expect(rails(page).getByText('Newer Title 0')).toHaveCount(6, { timeout: 30_000 });
        await expect(rails(page).getByText('Quiet Title 0')).toHaveCount(0);
        await expectSettled(page, before);
        const seen = await page.evaluate(() => Reflect.get(globalThis, '__titles') as string[]);
        expect(seen).toEqual(['Quiet Title 0', 'Newer Title 0']);
      } finally {
        await close();
      }
    });

    test('Given a finished search, When it reloads while the source refuses, Then the same results stay with no error', async ({
      browser,
      baseURL,
    }) => {
      const { page, gateway, close } = await openPhone(engine, browser, baseURL);
      try {
        await page.goto('/search?q=quiet');
        const first = page.getByText('Quiet Title 0').first();
        await expect(first).toBeVisible({ timeout: 30_000 });
        await expect.poll(() => savedKeys(page)).toHaveLength(1);
        await editSaved(page, { ageMs: 2 * HOUR });
        gateway.api = () => ({ retryAfterMs: 60_000 });
        const calls = gateway.apiTimes.length;
        await page.reload();
        await expect(first).toBeVisible({ timeout: 15_000 });
        await expectAsked(gateway, calls);
        await page.waitForTimeout(3_000);
        await expect(first).toBeVisible();
        expect(await alerts(page)).toEqual([]);
        const shifts = await readShifts(page);
        expect(sumShifts(shifts), JSON.stringify(shifts)).toBe(0);
        await shoot(page, `saved-${engine}-search`);
      } finally {
        await close();
      }
    });

    test('Given saved titles, When the reader signs out, Then the device forgets them', async ({
      browser,
      baseURL,
    }) => {
      const { page, close } = await openPhone(engine, browser, baseURL);
      try {
        await loadDiscover(page);
        await page.goto('/settings/app');
        await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
        await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe('/');
        await expect.poll(() => savedKeys(page)).toEqual([]);
      } finally {
        await close();
      }
    });

    test('Given damaged rows, or more than the allowance, Then Discover still loads and storage stays bounded', async ({
      browser,
      baseURL,
    }) => {
      const { page, close } = await openPhone(engine, browser, baseURL);
      try {
        await loadDiscover(page);
        await editSaved(page, 'corrupt');
        await page.reload();
        await expect(rails(page)).toHaveCount(6, { timeout: 60_000 });
        expect(await alerts(page)).toEqual([]);
        await expect.poll(() => savedKeys(page)).toHaveLength(6);
        await editSaved(page, 'flood');
        expect((await savedKeys(page)).length).toBe(146);
        await page.reload();
        await expect(rails(page)).toHaveCount(6, { timeout: 60_000 });
        await expect.poll(async () => (await savedKeys(page)).length).toBe(120);
      } finally {
        await close();
      }
    });
  });
}

test('Given saved titles, When Discover reloads with no connection, Then the titles stay under the offline note', async ({
  page,
  durableOnboarding,
  mockMangaDex,
}) => {
  await page.goto('/discover');
  const rail = rails(page).first();
  await expect(rail).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await savedKeys(page)).length).toBeGreaterThan(0);
  const card = rail.locator('[data-manga-card]').first();
  const title = await card.innerText();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // A second load is controlled by the worker, which then keeps this route's files.
  await page.reload();
  await expect(rail).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
  await editSaved(page, { ageMs: 2 * HOUR });
  await page.context().setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(rail).toBeVisible({ timeout: 30_000 });
  // Past the silent retries of the refresh that cannot go out.
  await page.waitForTimeout(8_000);
  expect(await card.innerText()).toBe(title);
  await expect(page.getByTestId('discover-offline-note')).toContainText(
    'Showing what is saved on this device',
  );
  await page.context().setOffline(false);
});
