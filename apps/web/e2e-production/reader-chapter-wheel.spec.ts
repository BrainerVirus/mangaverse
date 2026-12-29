import { readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';

import {
  fixturesDir,
  MANGADEX_APP_MANGA_ID,
  settledBox,
  showReaderControls,
  test,
} from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

/**
 * #893 iOS-timer-style chapter scroll wheel in the reader sheet, across phone (Chromium + WebKit),
 * desktop mouse drag / keyboard, and reduced motion.
 */
test.describe.configure({ timeout: 120_000 });

const CHAPTER_COUNT = 40;

async function serveChapters(page: Page, count: number) {
  await routeMangaDex(page, 'all', async (route, target) => {
    if (!/\/manga\/[^/?]+\/feed/.test(target)) return route.fallback();
    const parsed: unknown = JSON.parse(readFileSync(`${fixturesDir}/feed.json`, 'utf8'));
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('data' in parsed) ||
      !Array.isArray(parsed.data)
    ) {
      throw new Error('Unexpected MangaDex feed fixture shape');
    }
    const first: unknown = parsed.data[0];
    if (
      typeof first !== 'object' ||
      first === null ||
      !('attributes' in first) ||
      typeof first.attributes !== 'object' ||
      first.attributes === null
    ) {
      throw new Error('Unexpected MangaDex feed item shape');
    }
    const baseAttributes = first.attributes;
    const feed = {
      ...parsed,
      data: Array.from({ length: count }, (_, index) => ({
        ...first,
        id: `wheel-ch-${index + 1}`,
        attributes: {
          ...baseAttributes,
          translatedLanguage: 'en',
          chapter: String(index + 1),
          title: `Arc ${index + 1}`,
        },
      })),
      total: count,
    };
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify(feed),
    });
  });
}

async function openReaderAtChapter(page: Page, chapterNumber: number) {
  await serveChapters(page, CHAPTER_COUNT);
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  const firstChapterButton = page
    .getByRole('list', { name: 'Chapters' })
    .getByRole('button')
    .first();
  await expect(firstChapterButton).toBeVisible({ timeout: 30_000 });
  await firstChapterButton.click();
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 30_000 });

  const targetUrl = page.url().replace(/wheel-ch-\d+/, `wheel-ch-${chapterNumber}`);
  if (targetUrl !== page.url()) {
    await page.goto(targetUrl);
    await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 30_000 });
  }
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });
}

async function openChapterSheet(page: Page) {
  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  if (!(await toolbar.isVisible())) {
    await showReaderControls(page);
  }
  await toolbar.getByRole('button', { name: 'Chapters and language' }).click();
  const sheet = page.getByRole('dialog', { name: 'Chapters and language' });
  await expect(sheet).toBeVisible();
  return sheet;
}

test.describe('phone chapter wheel', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test(
    'Given 40 chapters on a phone, When opened on chapter 12, Then the wheel centers it in 3D and opens the scrolled chapter',
    { tag: '@webkit' },
    async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
      await openReaderAtChapter(page, 12);
      const sheet = await openChapterSheet(page);

      const wheel = sheet.getByRole('listbox', { name: 'Chapters' });
      await expect(wheel).toBeVisible();
      const options = wheel.getByRole('option');

      // Virtualized: mounts the overscan window around chapter 12 rather than all 40 rows.
      const mountedCount = await options.count();
      expect(mountedCount).toBeGreaterThanOrEqual(15);
      expect(mountedCount).toBeLessThan(CHAPTER_COUNT);

      const currentOption = wheel.locator('[aria-current="true"]');
      await expect(currentOption).toHaveAttribute('aria-selected', 'true');
      await expect(currentOption).toHaveAttribute('aria-posinset', '12');
      await expect(currentOption).toHaveAttribute('aria-setsize', String(CHAPTER_COUNT));
      await expect(currentOption).toContainText('Arc 12');

      // Centered chapter sits inside the fixed center band.
      const bandBox = await settledBox(sheet.locator('[data-chapter-wheel-band]'));
      const currentBox = await settledBox(currentOption);
      const bandCenter = bandBox.y + bandBox.height / 2;
      const currentCenter = currentBox.y + currentBox.height / 2;
      expect(Math.abs(currentCenter - bandCenter)).toBeLessThanOrEqual(2);
      expect(currentBox.height).toBeGreaterThanOrEqual(44);

      // Neighbor rows carry the 3D drum perspective/rotation transform and softer opacity.
      const neighborStyle = await wheel.locator('[aria-posinset="13"] > span').evaluate((el) => {
        const style = getComputedStyle(el);
        return { transform: style.transform, opacity: Number(style.opacity) };
      });
      expect(neighborStyle.transform).toContain('matrix3d');
      expect(neighborStyle.opacity).toBeLessThan(1);

      const doneButton = sheet.getByRole('button', { name: 'Done', exact: true });
      await expect(doneButton).toBeVisible();
      await expect(doneButton).toBeInViewport();
      await page.screenshot({ path: testInfo.outputPath('phone-chapter-wheel.png') });

      // Tapping a non-centered row centers it without immediately navigating away.
      const nextOption = wheel.locator('[aria-posinset="13"]');
      await nextOption.click();
      await expect(sheet).toBeVisible();
      await expect(page).toHaveURL(/wheel-ch-12(?:$|\?)/);
      await expect(nextOption).toHaveAttribute('aria-selected', 'true');
      const nextId = await nextOption.getAttribute('id');
      expect(nextId).toBeTruthy();
      await expect(wheel).toHaveAttribute('aria-activedescendant', nextId!);
      await expect(sheet.getByRole('button', { name: /Open .*Arc 13/ })).toBeVisible();
      await expect.poll(async () => wheel.evaluate((el) => Math.round(el.scrollTop / 48))).toBe(12);

      // Scroll the drum to chapter 25 and open it through the primary action button.
      await wheel.evaluate((el) => {
        el.scrollTop = 24 * 48;
      });
      await expect(wheel.locator('[aria-selected="true"]')).toHaveAttribute('aria-posinset', '25');
      const openButton = sheet.getByRole('button', { name: /Open .*Arc 25/ });
      await expect(openButton).toBeVisible();
      await openButton.click();

      await expect(sheet).toHaveCount(0);
      await expect(page).toHaveURL(/wheel-ch-25/);
    },
  );
});

test.describe('desktop chapter wheel', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('Given a desktop reader, When dragging with the mouse and using keyboard keys, Then drag scrolls cleanly and Enter opens the target', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await openReaderAtChapter(page, 12);
    const sheet = await openChapterSheet(page);
    const wheel = sheet.getByRole('listbox', { name: 'Chapters' });
    await expect(wheel).toBeVisible();

    const wheelBox = await settledBox(wheel);
    await page.screenshot({ path: testInfo.outputPath('desktop-chapter-wheel.png') });

    // Mouse drag scrolls the wheel without accidentally activating the row under the cursor.
    const startX = wheelBox.x + wheelBox.width / 2;
    const startY = wheelBox.y + wheelBox.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX, startY - 144, { steps: 10 });
    await page.mouse.up();

    await expect(sheet).toBeVisible();
    await expect
      .poll(async () => wheel.evaluate((el) => Math.round(el.scrollTop / 48)))
      .toBeGreaterThan(11);
    // The wheel coasts after the drag; the row to step from is the one it stops at.
    let last = -1;
    await expect
      .poll(
        async () => {
          const top = await wheel.evaluate((el) => el.scrollTop);
          const still = top === last;
          last = top;
          return still;
        },
        { intervals: [250] },
      )
      .toBe(true);

    // Keyboard stepping updates aria-selected and Enter opens that chapter.
    await wheel.focus();
    const beforeIndex = Number(
      await wheel.locator('[aria-selected="true"]').getAttribute('aria-posinset'),
    );
    await page.keyboard.press('ArrowDown');
    await expect(wheel.locator('[aria-selected="true"]')).toHaveAttribute(
      'aria-posinset',
      String(beforeIndex + 1),
    );
    await page.keyboard.press('Enter');

    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`wheel-ch-${beforeIndex + 1}(?:$|\\?)`));
  });

  test('Given reduced motion, When the chapter wheel opens, Then rows stay flat and Home + Enter jumps immediately', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openReaderAtChapter(page, 12);
    const sheet = await openChapterSheet(page);
    const wheel = sheet.getByRole('listbox', { name: 'Chapters' });
    await expect(wheel).toBeVisible();

    const transforms = await wheel
      .locator('[role="option"] > span')
      .evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).transform));
    expect(transforms.length).toBeGreaterThan(0);
    for (const transform of transforms) {
      expect(transform).toBe('none');
    }

    await wheel.focus();
    await page.keyboard.press('Home');
    await expect(wheel.locator('[aria-selected="true"]')).toHaveAttribute('aria-posinset', '1');
    await page.keyboard.press('Enter');

    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(/wheel-ch-1(?:$|\?)/);
  });

  test('Given a chapter wheel, When tapping non-centered vs centered rows and pressing boundary keys, Then centering, opening and ARIA stay in sync', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await openReaderAtChapter(page, 12);
    const sheet = await openChapterSheet(page);
    const wheel = sheet.getByRole('listbox', { name: 'Chapters' });
    await expect(wheel).toBeVisible();

    const assertActiveMatchesMounted = async (expectedChapter: number) => {
      const selected = wheel.locator('[aria-selected="true"]');
      await expect(selected).toHaveAttribute('aria-posinset', String(expectedChapter));
      const selectedId = await selected.getAttribute('id');
      expect(selectedId).toBeTruthy();
      await expect(wheel).toHaveAttribute('aria-activedescendant', selectedId!);
      await expect(
        sheet.getByRole('button', { name: new RegExp(`Open .*Arc ${expectedChapter}`) }),
      ).toBeVisible();
    };

    // Clicking a non-centered row scrolls it into center without opening immediately.
    const row13 = wheel.locator('[aria-posinset="13"]');
    await row13.click();
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(/wheel-ch-12(?:$|\?)/);
    await assertActiveMatchesMounted(13);
    await expect.poll(async () => wheel.evaluate((el) => Math.round(el.scrollTop / 48))).toBe(12);

    // Keyboard boundary moves at first chapter (Home + ArrowUp/PageUp/Home) never pin selection.
    await wheel.focus();
    await page.keyboard.press('Home');
    await assertActiveMatchesMounted(1);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('PageUp');
    await page.keyboard.press('Home');
    await assertActiveMatchesMounted(1);
    await page.keyboard.press('ArrowDown');
    await assertActiveMatchesMounted(2);

    // Keyboard jump to last chapter (End) + boundary keys leave subsequent scroll responsive.
    await page.keyboard.press('End');
    await assertActiveMatchesMounted(CHAPTER_COUNT);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('PageDown');
    await page.keyboard.press('End');
    await assertActiveMatchesMounted(CHAPTER_COUNT);

    await wheel.evaluate((el) => {
      el.scrollTop = 19 * 48;
    });
    await assertActiveMatchesMounted(20);

    // Clicking the now-centered row opens that chapter.
    await wheel.locator('[aria-posinset="20"]').click();
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(/wheel-ch-20(?:$|\?)/);
  });
});
