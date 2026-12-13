import { expect, type Locator } from '@playwright/test';

import { test, waitForPingQuiet } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

const MANGA_PATH = '/manga/dev-md-dc332d04-d3b0-413c-a767-70f5e451b031';
const TITLE = 'Kuro no Shoukanshi';

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('Given a library card over dark art, Then its title and source sit inside the frame below the cover', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto(MANGA_PATH);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  // The seeded local identity is hydrated from the recorded provider detail.
  expect(mockMangaDex.count).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Add to library' }).click();
  await waitForPingQuiet(page);

  await page.goto('/library');
  const frame = page.locator('[data-library-card] [data-manga-card]').first();
  await expect(frame).toBeVisible({ timeout: 20_000 });
  // Frame v2: no title plate over the art; the cover slot holds no text at all.
  await expect(page.locator('[data-card-plate]')).toHaveCount(0);
  const cover = frame.locator('[data-manga-cover]');
  await expect(cover.getByText(TITLE)).toHaveCount(0);

  const paint = await frame.evaluate((element) => {
    const styles = getComputedStyle(element);
    return { backgroundColor: styles.backgroundColor };
  });
  // The frame is painted in the theme's own card token: white on the default light preset.
  expect(paint.backgroundColor).toBe('rgb(255, 255, 255)');

  const title = frame.getByText(TITLE);
  const layout = await title.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const styles = getComputedStyle(element);
    return { top: rect.top, width: rect.width, height: rect.height, color: styles.color };
  });
  const coverBox = await cover.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { bottom: rect.bottom, height: rect.height };
  });
  // The title sits below the cover box, inside the frame (frame padding is 6px).
  expect(layout.top).toBeGreaterThanOrEqual(coverBox.bottom);
  expect(layout.width, JSON.stringify(layout)).toBeGreaterThan(0);
  expect(layout.height, JSON.stringify(layout)).toBeGreaterThan(0);
  expect(layout.color).not.toBe('rgba(0, 0, 0, 0)');
});

test('Given a library card, When it opens and Back is pressed, Then the library returns', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto(MANGA_PATH);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  // The seeded local identity is hydrated from the recorded provider detail.
  expect(mockMangaDex.count).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Add to library' }).click();
  await waitForPingQuiet(page);

  await page.goto('/library');
  const card = page.locator('[data-library-card] [data-manga-card] button').first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/manga\//);

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/library/, { timeout: 15_000 });
  await expect(page.locator('[data-library-card]')).toHaveCount(1);
});

test('Given unknown ids, Then each detail page names what is missing and offers a way back', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/manga/not-a-real-id');
  await expect(page.getByRole('heading', { name: 'Manga not found' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText('No results found')).toHaveCount(0);
  await page.getByRole('button', { name: 'Go Back' }).click();
  await expect(page).toHaveURL(/\/library/);

  await page.goto('/extensions/not-a-real-id');
  await expect(page.getByRole('heading', { name: 'Provider not found' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText('No provider installed')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to extensions' }).click();
  await expect(page).toHaveURL(/\/extensions(\?|$)/);
});

test('Given the theme gallery, Then each preview fills its column at 390 and 768', async ({
  page,
  quickOnboarding,
}) => {
  const measurePreviews = () =>
    page.locator('[data-theme-preview]').evaluateAll((elements) =>
      elements.slice(0, 2).map((element) => {
        const preview = element.getBoundingClientRect();
        const card = element.closest('button')?.getBoundingClientRect();
        return {
          width: preview.width,
          height: preview.height,
          cardWidth: card?.width ?? 0,
          left: card?.left ?? 0,
          right: card?.right ?? 0,
          top: card?.top ?? 0,
        };
      }),
    );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/theme');
  await expect(page.getByRole('heading', { name: 'Theme', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  // The gallery reads its themes from the data host, so wait for the first card.
  await expect(page.locator('[data-theme-preview]').first()).toBeVisible({ timeout: 20_000 });

  const mobile = await measurePreviews();
  expect(mobile).toHaveLength(2);
  expect(mobile[0]!.cardWidth).toBeGreaterThan(0);
  // Full column: the preview keeps the card's inner width instead of shrinking to its label.
  expect(mobile[0]!.width, JSON.stringify(mobile)).toBeGreaterThan(mobile[0]!.cardWidth - 12);
  // Two columns from the phone up (seventeen presets in one column ran past 8,000px): the first
  // two cards share a row, and each preview still fills its own column.
  expect(Math.abs(mobile[0]!.top - mobile[1]!.top), JSON.stringify(mobile)).toBeLessThan(2);
  expect(mobile[1]!.left, JSON.stringify(mobile)).toBeGreaterThan(mobile[0]!.right);
  expect(mobile[1]!.width, JSON.stringify(mobile)).toBeGreaterThan(mobile[1]!.cardWidth - 12);

  await page.setViewportSize({ width: 768, height: 900 });
  const tablet = await measurePreviews();
  expect(tablet[0]!.width, JSON.stringify(tablet)).toBeGreaterThan(tablet[0]!.cardWidth - 12);
  // Equal-height samples: side-by-side cards share one height.
  expect(Math.abs(tablet[0]!.height - tablet[1]!.height), JSON.stringify(tablet)).toBeLessThan(2);
  expect(Math.abs(tablet[0]!.width - tablet[1]!.width), JSON.stringify(tablet)).toBeLessThan(2);
});

test('Given reader settings and the theme editor, Then both sliders expose the shared visible track', async ({
  page,
  quickOnboarding,
}) => {
  const assertTrack = async (slider: Locator) => {
    await expect(slider).toBeVisible({ timeout: 30_000 });
    const track = slider.locator('xpath=ancestor::*[contains(@class, "slider-track")]');
    const indicator = track.locator('[data-slot="slider-indicator"]');
    await expect(track).toHaveCSS('height', '6px');
    await expect(track).not.toHaveCSS('box-shadow', 'none');
    await expect(indicator).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const painted = await indicator.boundingBox();
    const rail = await track.boundingBox();
    expect(painted?.width).toBeGreaterThan(0);
    expect(painted?.width).toBeLessThan(rail?.width ?? 0);
  };

  await page.goto('/settings/reader');
  await assertTrack(page.getByRole('slider', { name: 'Preload ahead', exact: true }));

  await page.goto('/theme/editor');
  await assertTrack(
    page
      .getByTestId('seed-light-background')
      .getByRole('slider', { name: 'Canvas lightness', exact: true }),
  );
});

test('Given the seeded MangaDex description, Then the detail page shows plain prose', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto(MANGA_PATH);
  const description = page.getByText(/Character Designer/);
  await expect(description).toBeVisible({ timeout: 30_000 });

  const text = (await description.textContent()) ?? '';
  expect(text).not.toContain('**');
  expect(text).not.toContain('___');
  expect(text).not.toContain('](');
  expect(text).toContain('Character Designer: Kurogin (DIGS)');
  await expect(page.getByText('• Official English Light Novel')).toBeVisible();
  expect(mockMangaDex.count).toBeGreaterThan(0);
});
