import { expect } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, settledBox, test } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

test('Given a collapsed settings section, When it opens and closes, Then its height eases instead of snapping', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  // The duplicate review lives on the Sources tab since the W3.2 detail redesign (§3.5).
  await page.getByRole('tab', { name: 'Shops' }).click();
  const section = page.getByRole('region', { name: 'Possible duplicates' });
  await expect(section).toBeVisible({ timeout: 40_000 });
  await section.scrollIntoViewIfNeeded();
  const height = async () => Math.round((await section.boundingBox())!.height);
  const toggle = section.getByRole('button', { name: 'Possible duplicates' });
  const closed = await height();

  await toggle.click();
  // Sampled while the 300ms ease is travelling: strictly between the closed and open heights.
  await page.waitForTimeout(90);
  const mid = await height();
  const open = Math.round((await settledBox(section)).height);
  expect(open).toBeGreaterThan(closed + 20);
  expect(mid).toBeGreaterThan(closed);
  expect(mid).toBeLessThan(open);

  await toggle.click();
  await page.waitForTimeout(90);
  const midClosing = await height();
  expect(midClosing).toBeGreaterThan(closed);
  expect(midClosing).toBeLessThan(open);
  await expect.poll(height, { timeout: 3_000 }).toBeLessThanOrEqual(closed + 1);
});

test('Given settings sections that are open from the start, When the page loads, Then none eases in from zero height', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/settings/app');
  await expect(page.getByRole('heading', { name: 'App settings' })).toBeVisible({
    timeout: 40_000,
  });

  // Only a collapsible section uses the easing wrapper; an always-open one must render at its
  // full height from the first frame, so there is no wrapper to find and nothing to grow.
  await expect(page.locator('.collapsible-grid')).toHaveCount(0);
  const first = page.locator('section, [data-slot="card"]').first();
  const before = Math.round((await first.boundingBox())!.height);
  await page.waitForTimeout(400);
  expect(Math.round((await first.boundingBox())!.height)).toBe(before);
});

test('Given a section that is still opening, When a control in it is scrolled to, Then the body does not slide inside its clip', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/settings/reader');
  const toggle = page
    .locator('[data-settings-section]')
    .getByRole('button', { name: 'Advanced', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false', { timeout: 40_000 });
  // Pressed and sampled in the page, so a slow driver cannot miss the 300 ms opening. On its
  // first frames the body is taller than its clip: a clip that can scroll would take the scroll
  // itself, then drift back as it grows and move the control out from under a press.
  const offsets = await toggle.evaluate(async (button: HTMLElement) => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const find = () => document.querySelector('[role="switch"][aria-label="Reader diagnostics"]');
    button.click();
    for (let tries = 0; find() === null && tries < 60; tries += 1) await frame();
    const control = find()!;
    const clip = control.closest('.collapsible-grid')!.firstElementChild!;
    const opening = clip.clientHeight < clip.scrollHeight - 1;
    const scrolled: number[] = [];
    while (scrolled.length < 10) {
      control.scrollIntoView({ block: 'center' });
      scrolled.push(clip.scrollTop);
      await frame();
    }
    return { scrolled, opening };
  });
  expect(offsets.opening, 'sampled while the section was opening').toBe(true);
  expect(Math.max(...offsets.scrolled)).toBe(0);
});
