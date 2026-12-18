import { readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';

import { fixturesDir, reloadDurable, test, waitForPingQuiet } from './helpers.js';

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

  await page.route('**/api.mangadex.org/**', async (route) => {
    const url = route.request().url();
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

/** Adds two new chapters to the recorded feed so one check reports two release events. */
async function mockNewChapters(page: Page): Promise<void> {
  const feed = readFixture<{ data: Record<string, unknown>[] }>('feed.json');
  const base = feed.data[0] as { id: string; attributes: Record<string, unknown> };
  const extended = {
    ...feed,
    data: [
      ...feed.data,
      {
        ...base,
        id: 'e2e00000-0000-4000-8000-000000000099',
        attributes: {
          ...base.attributes,
          chapter: '3',
          title: 'New Arrival',
          publishAt: '2026-09-01T00:00:00+00:00',
          readableAt: '2026-09-01T00:00:00+00:00',
        },
      },
      {
        ...base,
        id: 'e2e00000-0000-4000-8000-000000000098',
        attributes: {
          ...base.attributes,
          chapter: '4',
          title: 'Second Arrival',
          publishAt: '2026-09-02T00:00:00+00:00',
          readableAt: '2026-09-02T00:00:00+00:00',
        },
      },
    ],
  };

  await page.route('**/api.mangadex.org/**', async (route) => {
    const url = route.request().url();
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

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

function badgeLink(page: Page, name: string) {
  return page.locator(`a[aria-label="${name}"]:visible`);
}

test('Given two titles and a failing provider, When updates are checked, Then events group by day, Read next new and dismiss update the badge and failures retry clears', async ({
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
  const libraryUpdates = page.getByRole('region', { name: 'Library updates' });
  await libraryUpdates.getByRole('button', { name: 'Check for updates' }).click();
  await expect(libraryUpdates.getByRole('status')).toContainText('2 checked', {
    timeout: 30_000,
  });
  await expect(libraryUpdates.getByRole('status')).toContainText('0 new chapters');

  await mockNewChapters(page);
  secondFails = true;

  // The Library header action reaches the durable inbox.
  await page.goto('/library');
  await page.getByRole('button', { name: 'Updates', exact: true }).click();
  await expect(page).toHaveURL(/\/library\/updates/);
  await expect(page.getByRole('heading', { level: 1, name: 'Updates' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText("You're all caught up")).toBeAttached();
  await expect(page.getByRole('button', { name: 'Read next new' })).toBeDisabled();

  // A user-triggered check records one event per genuinely new chapter and the provider failure.
  await page.getByRole('button', { name: 'Check for updates' }).first().click();
  const today = page.getByRole('list', { name: 'Today' });
  await expect(today.getByText(TITLE)).toHaveCount(2, { timeout: 30_000 });
  await expect(today.getByText('Ch. 3 - New Arrival')).toBeVisible();
  await expect(today.getByText('Ch. 4 - Second Arrival')).toBeVisible();

  // Badge appears on the Library nav item and survives a durable reload.
  await expect(badgeLink(page, 'Library, 2 new updates')).toHaveCount(1);
  await expect(badgeLink(page, 'Library, 2 new updates').getByText('2')).toBeVisible();

  // Failures are grouped per provider with the affected title, reason and Retry.
  const failures = page.locator('section[aria-labelledby="updates-failures-heading"]');
  await expect(
    failures.getByRole('heading', { level: 2, name: 'Provider failures' }),
  ).toBeVisible();
  await expect(failures.getByRole('heading', { level: 3, name: 'MangaDex' })).toBeVisible();
  const failureList = failures.getByRole('list', { name: 'Failures from MangaDex' });
  await expect(failureList).toContainText(SECOND_TITLE);
  await expect(failureList).toContainText('Failed');

  await reloadDurable(page);
  await expect(page.getByRole('list', { name: 'Today' }).getByText(TITLE)).toHaveCount(2, {
    timeout: 20_000,
  });
  await expect(badgeLink(page, 'Library, 2 new updates')).toHaveCount(1);
  await expect(
    page
      .locator('section[aria-labelledby="updates-failures-heading"]')
      .getByRole('list', { name: 'Failures from MangaDex' }),
  ).toContainText(SECOND_TITLE);

  // On a phone viewport the inbox and its bottom-bar badge fit without horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(badgeLink(page, 'Library, 2 new updates')).toHaveCount(1);
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Read next new opens the earliest-detected tie's lowest chapter (Ch. 3), marks it seen and
  // decrements the badge to one unseen update.
  await page.getByRole('button', { name: 'Read next new' }).click();
  await expect(page).toHaveURL(/\/reader\/[^/]+$/, { timeout: 20_000 });
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 20_000 });
  await waitForPingQuiet(page);

  await page.goto('/library/updates');
  await expect(badgeLink(page, 'Library, 1 new update')).toHaveCount(1, { timeout: 20_000 });
  const todayAfterRead = page.getByRole('list', { name: 'Today' });
  await expect(todayAfterRead.getByText(TITLE)).toHaveCount(2);
  await expect(todayAfterRead.getByText('New', { exact: true })).toHaveCount(1);

  // Dismissing the remaining unseen event clears the badge; the seen row stays, then dismiss
  // both to reach the calm empty inbox.
  const secondArrivalRow = todayAfterRead
    .getByRole('listitem')
    .filter({ hasText: 'Second Arrival' });
  await secondArrivalRow.getByRole('button', { name: /^Dismiss/ }).click();
  await expect(todayAfterRead.getByText('Second Arrival')).toHaveCount(0);
  await expect(badgeLink(page, 'Library')).toHaveCount(1);
  await expect(badgeLink(page, 'Library, 1 new update')).toHaveCount(0);

  const newArrivalRow = todayAfterRead.getByRole('listitem').filter({ hasText: 'New Arrival' });
  await newArrivalRow.getByRole('button', { name: /^Dismiss/ }).click();
  await expect(page.getByText("You're all caught up")).toBeAttached();
  await expect(page.getByRole('button', { name: 'Read next new' })).toBeDisabled();

  // Retrying the failed title succeeds and removes the provider failures section.
  await page.goto('/library/updates');
  secondFails = false;
  const retryFailures = page.locator('section[aria-labelledby="updates-failures-heading"]');
  await retryFailures
    .getByRole('listitem')
    .filter({ hasText: SECOND_TITLE })
    .getByRole('button', { name: 'Retry', exact: true })
    .click();
  await expect(page.locator('section[aria-labelledby="updates-failures-heading"]')).toHaveCount(0, {
    timeout: 30_000,
  });
});
