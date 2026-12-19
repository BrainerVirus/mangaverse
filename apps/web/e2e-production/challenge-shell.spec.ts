import { readFile } from 'node:fs/promises';

import { expect, type Page } from '@playwright/test';

import { artifactPath, horizontalOverflow, shellGeometry, test } from './challenge-helpers.js';
import { reloadDurable, waitForPingQuiet } from './helpers.js';

/**
 * #492 shell/UX sweep: the mobile More sheet keeps the shell and scroll stable,
 * the theme switch is durable, and Diagnostics/backup exports produce a real
 * download on a phone viewport. Each flow ends with an idle stability watch.
 */

test.describe.configure({ timeout: 180_000 });

const EVENT_LOG_KEY = 'mangaverse.diagnostics.event-log.v1';

async function readShell(page: Page) {
  return page.evaluate(() => {
    const shell = document.querySelector('[data-app-shell]');
    const main = document.querySelector('main');
    const heading = document.querySelector('h1');
    return {
      shellHeight: shell?.getBoundingClientRect().height ?? 0,
      mainScrollTop: main?.scrollTop ?? 0,
      scrollY: window.scrollY,
      headingTop: heading?.getBoundingClientRect().top ?? 0,
      viewportHeight: window.innerHeight,
    };
  });
}

test('Given a scrolled phone page, When the More sheet opens and closes, Then the shell height and scroll survive and the sheet fits', async ({
  page,
  stability,
  quickOnboarding,
}, testInfo) => {
  // Only the mobile projects have the More sheet; the desktop project skips this
  // flow (it is covered by the mobile projects and existing shell specs).
  if (!testInfo.project.name.includes('mobile')) return;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/settings');
  const menu = page.getByRole('button', { name: 'Open navigation menu' });
  await expect(menu).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Settings' }).first()).toBeVisible({
    timeout: 30_000,
  });

  await page.evaluate(() => {
    const main = document.querySelector('main');
    if (main !== null) main.scrollTop = 220;
    window.scrollTo(0, 220);
  });
  const before = await readShell(page);
  expect(before.mainScrollTop + before.scrollY, 'page must be scrollable').toBeGreaterThan(0);

  await menu.click();
  const sheet = page.getByRole('dialog', { name: 'More' });
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(450);

  const geometry = await page.evaluate(() => {
    const popup = document.querySelector('[role="dialog"]');
    const rect = popup?.getBoundingClientRect() ?? null;
    const last = [...document.querySelectorAll('[role="dialog"] a')]
      .at(-1)
      ?.getBoundingClientRect();
    return {
      popupBottom: rect?.bottom ?? Number.NaN,
      popupHeight: rect?.height ?? Number.NaN,
      viewportHeight: window.innerHeight,
      lastBottom: last?.bottom ?? Number.NaN,
    };
  });
  expect(geometry.popupBottom).toBeLessThanOrEqual(geometry.viewportHeight + 1);
  expect(geometry.popupHeight).toBeLessThanOrEqual(geometry.viewportHeight);
  expect(geometry.lastBottom).toBeLessThanOrEqual(geometry.viewportHeight + 1);
  await page.screenshot({ path: artifactPath(testInfo, 'more-sheet-open-390.png') });

  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);
  await page.waitForTimeout(500);

  const after = await readShell(page);
  expect(after.shellHeight, 'shell height').toBeCloseTo(before.shellHeight, 0);
  expect(after.scrollY, 'document scroll').toBeCloseTo(before.scrollY, 0);
  expect(after.mainScrollTop, 'main scroll').toBeCloseTo(before.mainScrollTop, 0);
  // Sub-pixel scroll restore: under 2px, not a visible jump, while the scroll
  // offsets above stay exact.
  expect(
    Math.abs(after.headingTop - before.headingTop),
    `heading shift ${after.headingTop - before.headingTop}px`,
  ).toBeLessThanOrEqual(2);
  await page.screenshot({ path: artifactPath(testInfo, 'more-sheet-closed-390.png') });

  await stability.settle();
  const idle = await stability.watch(15_000);
  stability.expectClean('More sheet open/close', idle);
});

test('Given the theme gallery, When dark mode is enabled, Then it is applied, durable across reload and stable', async ({
  page,
  stability,
  quickOnboarding,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/theme');
  const dark = page
    .getByRole('radiogroup', { name: 'Color mode' })
    .getByRole('radio', { name: 'Dark', exact: true });
  await expect(dark).toBeVisible({ timeout: 30_000 });
  const wasDark = (await dark.getAttribute('aria-checked')) === 'true';
  if (!wasDark) await dark.click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await waitForPingQuiet(page);
  await page.screenshot({ path: artifactPath(testInfo, 'theme-dark-390.png'), fullPage: true });

  await reloadDurable(page);
  await expect(page.locator('html')).toHaveClass(/\bdark\b/, { timeout: 30_000 });
  await expect(
    page
      .getByRole('radiogroup', { name: 'Color mode' })
      .getByRole('radio', { name: 'Dark', exact: true }),
  ).toHaveAttribute('aria-checked', 'true');

  const overflow = await horizontalOverflow(page);
  expect(overflow.documentOverflow).toBeLessThanOrEqual(0);

  await stability.settle();
  const idle = await stability.watch(15_000);
  stability.expectClean('theme dark after reload', idle);
});

test('Given seeded diagnostics events, When the phone page renders and exports, Then it fits, downloads the log and makes no outbound request', async ({
  page,
  stability,
  quickOnboarding,
}, testInfo) => {
  await page.addInitScript(
    ({ key }) => {
      localStorage.setItem(
        key,
        JSON.stringify([
          {
            id: 'sweep-error',
            at: '2026-12-09T10:00:00.000Z',
            kind: 'error',
            message: 'GET https://api.mangadex.org/manga?token=s3cret failed',
            code: 'provider-unavailable',
            providerId: 'mangadex',
          },
        ]),
      );
    },
    { key: EVENT_LOG_KEY },
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/diagnostics');
  const section = page.getByRole('region', { name: 'Event log' });
  await expect(section).toBeVisible({ timeout: 30_000 });
  await expect(section.getByText('error', { exact: true })).toBeVisible();

  const overflow = await horizontalOverflow(page);
  expect(overflow.documentOverflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: artifactPath(testInfo, 'diagnostics-390.png'), fullPage: true });

  const outbound: string[] = [];
  const appOrigin = new URL(page.url()).origin;
  const handler = (request: { url(): string }) => {
    const url = new URL(request.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return;
    if (url.origin === appOrigin) return;
    outbound.push(request.url());
  };
  page.on('request', handler);

  const logDownload = page.waitForEvent('download');
  await section.getByRole('button', { name: 'Export log' }).click();
  const logPath = await (await logDownload).path();
  const exported = await readFile(logPath, 'utf8');
  expect(exported).toContain('https://api.mangadex.org/manga');
  expect(exported).not.toContain('s3cret');
  page.off('request', handler);
  expect(outbound).toEqual([]);

  await stability.settle();
  const idle = await stability.watch(15_000);
  stability.expectClean('diagnostics export', idle);
});

test('Given an empty phone library, When a backup export is requested, Then a valid JSON file downloads and the page settles', async ({
  page,
  stability,
  quickOnboarding,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/backup');
  await expect(page.getByRole('heading', { name: /Backup/i }).first()).toBeVisible({
    timeout: 30_000,
  });

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Create backup' }).last().click();
  const raw = await readFile(await (await download).path(), 'utf8');
  const backup = JSON.parse(raw) as { schemaVersion: number; library?: unknown[] };
  expect(backup.schemaVersion).toBeGreaterThanOrEqual(1);
  expect(Array.isArray(backup.library)).toBe(true);
  await page.screenshot({ path: artifactPath(testInfo, 'backup-390.png'), fullPage: true });

  const geometry = await shellGeometry(page);
  expect(geometry?.barLeft).toBe(0);

  await stability.settle();
  const idle = await stability.watch(15_000);
  stability.expectClean('backup export', idle);
});
