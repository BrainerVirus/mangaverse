import { readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';

import {
  fixturesDir,
  keepUnsignedProvider,
  openLibraryFilters,
  reloadDurable,
  test,
  waitForPingQuiet,
} from './helpers.js';
import { seedShelves } from './library-seed.js';
import { routeMangaDex } from './mangadex-route.js';

const MANGA_PATH = '/manga/dev-md-dc332d04-d3b0-413c-a767-70f5e451b031';
const TITLE = 'Kuro no Shoukanshi';

const SECOND_MANGA_ID = 'e2e00000-0000-4000-8000-000000000002';
const SECOND_TITLE = 'Second Signal';
const SECOND_PATH = `/manga/dev-md-${SECOND_MANGA_ID}`;

test.describe.configure({ timeout: 180_000 });

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

function readFixture<T>(name: string): T {
  return JSON.parse(readFileSync(`${fixturesDir}/${name}`, 'utf8')) as T;
}

/** A second manga served by cloning the recorded fixtures under another id. */
async function mockSecondTitle(page: Page, isFeedFailing: () => boolean): Promise<void> {
  const detail = readFixture<{
    data: { id: string; attributes: { title: Record<string, string> } };
  }>('detail.json');
  const secondDetail = structuredClone(detail);
  secondDetail.data.id = SECOND_MANGA_ID;
  secondDetail.data.attributes.title = { en: SECOND_TITLE };

  const feed = readFixture<{ data: { id: string }[] }>('feed.json');
  const secondFeed = {
    ...feed,
    data: feed.data.map((chapter, index) => ({
      ...chapter,
      id: chapter.id.replace(/^[0-9a-f]{8}/, `e2e0000${index + 1}`),
    })),
  };

  await routeMangaDex(page, 'all', async (route, url) => {
    if (url.includes(`/manga/${SECOND_MANGA_ID}/feed`)) {
      if (isFeedFailing()) {
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ result: 'error' }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(secondFeed),
      });
    }
    if (new RegExp(`/manga/${SECOND_MANGA_ID}(\\?|$)`).test(url)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(secondDetail),
      });
    }
    return route.fallback();
  });
}

/** Adds a chapter to the recorded feed so an update check reports real news. */
async function mockNewChapter(page: Page): Promise<void> {
  const feed = readFixture<{ data: Record<string, unknown>[] }>('feed.json');
  const extended = {
    ...feed,
    data: [
      ...feed.data,
      {
        ...feed.data[0],
        id: 'e2e00000-0000-4000-8000-000000000099',
        attributes: {
          ...(feed.data[0]?.attributes as Record<string, unknown>),
          chapter: '3',
          title: 'New Arrival',
          publishAt: '2026-09-01T00:00:00+00:00',
          readableAt: '2026-09-01T00:00:00+00:00',
        },
      },
    ],
  };

  await routeMangaDex(page, 'all', async (route, url) => {
    if (/\/manga\/[^/?]+\/feed/.test(url) && !url.includes(SECOND_MANGA_ID)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(extended),
      });
    }
    return route.fallback();
  });
}

async function addTitleToLibrary(page: Page, path: string, title: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole('heading', { name: title })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('In library')).toBeVisible();
  await waitForPingQuiet(page);
  await page.goto('/library');
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 20_000 });
}

async function readFirstChapter(page: Page, path: string): Promise<void> {
  await page.goto(path);
  const chapter = page.getByRole('button', { name: /^Open Chapter 1\b/ }).first();
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page).toHaveURL(/\/reader\/dev-md-ch-/);
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 20_000 });
  await waitForPingQuiet(page);
}

/** The check beside Search and Filters; its name also says what the last check left. */
function checkButton(page: Page) {
  return page.locator('main').getByRole('button', { name: /^Check for updates/ });
}

/** How a check ended, in a toast. */
function resultToast(page: Page, text: string) {
  return page.locator('[data-sonner-toast]').filter({ hasText: text });
}

/** The last report over the page, from the Filters sheet. */
async function openReport(page: Page) {
  await openLibraryFilters(page);
  await page
    .getByRole('dialog', { name: 'Filters' })
    .getByRole('button', { name: '1 failed. Review' })
    .click();
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** The router serializes array search params as one JSON value; verify the hand-off parsed. */
async function expectMigrationHandoff(page: Page, mangaId: string, source: string) {
  await expect(page).toHaveURL(/\/advanced\/migration\?/);
  const url = new URL(page.url());
  expect(url.searchParams.get('source')).toBe(source);
  expect(JSON.parse(url.searchParams.get('ids') ?? '[]')).toEqual([mangaId]);
  await expect(page.getByRole('combobox', { name: 'Source provider' })).toContainText('MangaDex');
}

/** Picks the alternate target and continues so the wizard lists the handed-off title. */
async function expectMigrationCandidate(page: Page, title: string) {
  await page.getByRole('combobox', { name: 'Target provider' }).click();
  await page.getByRole('option', { name: 'Alternate Source', exact: true }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(
    page.getByRole('list', { name: 'Migration candidates' }).getByText(title),
  ).toBeVisible({ timeout: 20_000 });
}

/** Back from the titles step lands on the providers step, then back to the origin page. */
async function backToOrigin(page: Page) {
  await page.goBack();
  await expect(page.getByRole('navigation', { name: 'Migration steps' })).toBeVisible({
    timeout: 20_000,
  });
  await page.goBack();
}

const ALTERNATE_MANIFEST_URL = 'https://e2e.example/alternate/manifest.json';

async function installAlternateProvider(page: Page): Promise<void> {
  await page.route(ALTERNATE_MANIFEST_URL, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'alternate-source',
        name: 'Alternate Source',
        version: '1.0.0',
        source: { url: 'https://e2e.example/alternate' },
        compatibility: { platforms: ['web', 'desktop'] },
        capabilities: { 'discovery.search': true, 'metadata.details': true },
        permissions: ['network.http'],
        languages: ['en'],
        contentFlags: { nsfw: false, suggestive: false, violence: false },
      }),
    }),
  );
  await page.goto('/extensions?install=1');
  const dialog = page.getByRole('dialog', { name: 'Install provider' });
  await dialog.getByLabel('Manifest URL').fill(ALTERNATE_MANIFEST_URL);
  await dialog.getByRole('button', { name: 'Review manifest' }).click();
  await expect(dialog.getByText('Alternate Source')).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Confirm install' }).click();
  await expect(dialog).toHaveCount(0, { timeout: 20_000 });
  await keepUnsignedProvider(page, 'alternate-source');
}

test('Given two titles and one failing provider, When updates are checked, Then the report persists and a retry clears it', async ({
  page,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  let secondFails = false;
  await mockSecondTitle(page, () => secondFails);

  await addTitleToLibrary(page, SECOND_PATH, SECOND_TITLE);
  await addTitleToLibrary(page, MANGA_PATH, TITLE);

  // The first check for each title seeds its release baseline and records no events.
  await checkButton(page).click();
  await expect(resultToast(page, 'Up to date')).toBeVisible({ timeout: 30_000 });

  await mockNewChapter(page);

  // Reading one title puts it in Continue reading; the other stays unread.
  await readFirstChapter(page, MANGA_PATH);
  secondFails = true;

  await page.goto('/library');
  await expect(page.getByRole('region', { name: 'Continue reading' })).toContainText(TITLE);

  await checkButton(page).click();

  // The provider failure is reported per title; the other title still finishes.
  await expect(resultToast(page, '1 failed')).toBeVisible({ timeout: 30_000 });
  const failed = page.getByRole('button', { name: 'Check for updates. 1 failed' });
  await expect(failed).toBeVisible();
  await openReport(page);
  const report = page.getByRole('dialog', { name: 'Updates' });
  await expect(report).toContainText('1 new chapter');
  await expect(report).toContainText('1 failed');
  const failures = report.getByRole('list', { name: 'Update failures' });
  await expect(failures).toContainText(SECOND_TITLE);
  await expect(failures).toContainText('Failed');

  // The last report survives a reload.
  await reloadDurable(page);
  await expect(failed).toBeVisible({ timeout: 20_000 });
  await openReport(page);
  await expect(failures).toContainText(SECOND_TITLE);

  // Retry only the failed title; the merged report has no failures left.
  secondFails = false;
  await report
    .getByRole('listitem')
    .filter({ hasText: SECOND_TITLE })
    .getByRole('button', { name: 'Retry', exact: true })
    .click();
  await expect(report).toContainText('2 checked', { timeout: 30_000 });
  await expect(report).not.toContainText('failed');
  await expect(failures).toHaveCount(0);

  // Clearing the report is persisted: a reload offers the first check again.
  await report.getByRole('button', { name: 'Clear report' }).click();
  await page.keyboard.press('Escape');
  await reloadDurable(page);
  await expect(page.getByRole('button', { name: 'Check for updates', exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await openLibraryFilters(page);
  await expect(page.getByRole('dialog', { name: 'Filters' }).getByText(/^Checked/)).toHaveCount(0);
});

test('Given a failing provider and an alternate source, When the failure is viewed in the provider settings and Updates, Then Choose another source opens migration preselected', async ({
  page,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  let secondFails = false;
  await mockSecondTitle(page, () => secondFails);
  await addTitleToLibrary(page, SECOND_PATH, SECOND_TITLE);

  // Seed the baseline: the clean report keeps a healthy provider detail calm.
  await page.goto('/library');
  await checkButton(page).click();
  await expect(resultToast(page, 'Up to date')).toBeVisible({ timeout: 30_000 });
  await page.goto('/extensions/mangadex');
  await expect(page.getByRole('region', { name: 'Provider details' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole('heading', { name: 'Affected titles' })).toHaveCount(0);

  // Make the provider fail and persist the report.
  secondFails = true;
  await page.goto('/library');
  await checkButton(page).click();
  await expect(resultToast(page, '1 failed')).toBeVisible({ timeout: 30_000 });
  // The count shows while the run is still finishing; leave only once the report is durable.
  await waitForPingQuiet(page);

  await installAlternateProvider(page);

  // Updates failures expose the title-level action alongside Retry.
  await page.goto('/library/updates');
  const failures = page.locator('section[aria-labelledby="updates-failures-heading"]');
  await expect(failures.getByText(SECOND_TITLE)).toBeVisible({ timeout: 20_000 });
  await failures.getByRole('button', { name: `Choose another source for ${SECOND_TITLE}` }).click();
  await expectMigrationHandoff(page, `dev-md-${SECOND_MANGA_ID}`, 'mangadex');
  await expectMigrationCandidate(page, SECOND_TITLE);
  await backToOrigin(page);
  await expect(page).toHaveURL(/\/library\/updates/);
  await expect(failures.getByText(SECOND_TITLE)).toBeVisible({ timeout: 20_000 });

  // The provider detail lists the affected title with the same action.
  await page.goto('/extensions/mangadex');
  const detail = page.getByRole('region', { name: 'Provider details' });
  await expect(detail.getByRole('heading', { name: 'Affected titles' })).toBeVisible({
    timeout: 20_000,
  });
  const affected = detail.getByRole('list', { name: 'Affected library titles' });
  await expect(affected).toContainText(SECOND_TITLE);
  await expect(affected).toContainText('Failed');
  await detail.getByRole('button', { name: `Choose another source for ${SECOND_TITLE}` }).click();
  await expectMigrationHandoff(page, `dev-md-${SECOND_MANGA_ID}`, 'mangadex');
  await expectMigrationCandidate(page, SECOND_TITLE);
  await backToOrigin(page);
  await expect(detail.getByRole('heading', { name: 'Affected titles' })).toBeVisible({
    timeout: 20_000,
  });
});

test('Given a phone viewport, When the library and a title are opened, Then sections fit, status persists and progress resumes', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSecondTitle(page, () => false);

  await addTitleToLibrary(page, MANGA_PATH, TITLE);
  await addTitleToLibrary(page, SECOND_PATH, SECOND_TITLE);
  await readFirstChapter(page, MANGA_PATH);

  await page.goto('/library');
  await expect(page.getByRole('region', { name: 'Continue reading' })).toContainText(TITLE);
  await expect(page.getByRole('region', { name: 'New chapters' })).toContainText(SECOND_TITLE);
  await expectNoHorizontalOverflow(page);

  // Status changes from the hero overflow menu since the W3.2 detail redesign (§3.5:
  // Reading status is one of its items), and the About tab reads the persisted value back.
  await page.goto(MANGA_PATH);
  await page.getByRole('button', { name: `More actions for ${TITLE}` }).click();
  // A phone gets the coarse-pointer sheet of rows; a fine pointer gets the menu.
  await page
    .getByRole('menuitem', { name: 'Completed' })
    .or(page.locator('[data-slot="action-menu-row"]').filter({ hasText: /^Completed$/ }))
    .click();
  await waitForPingQuiet(page);
  await reloadDurable(page);
  await page.getByRole('tab', { name: 'About' }).click();
  await expect(page.getByLabel('Reading status')).toContainText('Completed', {
    timeout: 20_000,
  });
  await expectNoHorizontalOverflow(page);

  // The resume tile opens the reader on the chapter that was last read.
  await page.goto('/library');
  const continueSection = page.getByRole('region', { name: 'Continue reading' });
  await expect(continueSection).toContainText(TITLE);
  await continueSection.getByRole('button', { name: /^Continue reading/ }).click();
  await expect(page).toHaveURL(/\/reader\/dev-md-ch-/);
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 20_000 });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('Given a phone and a long list of failures, When the report is scrolled by wheel or by touch, Then its last button comes into reach under a title that stays', async ({
    page,
    localQuickOnboarding,
    mockMangaDex,
  }) => {
    await seedShelves(page, { titles: 14, reading: 1 });
    await routeMangaDex(page, 'all', (route, url) =>
      /\/manga\/seed-\d+/.test(url)
        ? route.fulfill({
            status: 404,
            contentType: 'application/json',
            body: '{"result":"error"}',
          })
        : route.fallback(),
    );
    await page.goto('/library');
    await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 30_000 });
    await openLibraryFilters(page);
    const filters = page.getByRole('dialog', { name: 'Filters' });
    await filters.getByRole('button', { name: 'Check for updates' }).click();
    // Starting a check closes the sheet; the result comes as a toast.
    await expect(resultToast(page, '14 failed')).toBeVisible({ timeout: 90_000 });
    await openLibraryFilters(page);
    await filters.getByRole('button', { name: '14 failed. Review' }).click();

    const report = page.getByRole('dialog', { name: 'Updates' });
    await expect(report.getByRole('list', { name: 'Update failures' })).toBeVisible();
    const title = report.getByRole('heading', { name: 'Updates' });
    const last = report.getByRole('button', { name: 'Check for updates' });
    await expect(title).toBeInViewport();
    await expect(last).not.toBeInViewport();

    await page.mouse.move(195, 600);
    await page.mouse.wheel(0, 6_000);
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect(title).toBeInViewport({ ratio: 1 });
    await page.mouse.wheel(0, -6_000);
    await expect(last).not.toBeInViewport();

    const cdp = await page.context().newCDPSession(page);
    // Sent move by move: on Linux, Chromium's `synthesizeScrollGesture` sends no moves at all.
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...ys: number[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: ys.map((y) => ({ x: 195, y })) });
    await expect(async () => {
      await touch('touchStart', 700);
      for (let y = 650; y >= 250; y -= 50) await touch('touchMove', y);
      await touch('touchEnd');
      await expect(last).toBeInViewport({ ratio: 1, timeout: 500 });
    }).toPass({ timeout: 30_000 });
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect(title).toBeInViewport({ ratio: 1 });
  });
});
