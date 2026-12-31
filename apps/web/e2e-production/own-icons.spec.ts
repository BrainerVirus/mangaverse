import { expect, type Locator, type Page } from '@playwright/test';

import { test } from './helpers.js';

// DESIGN.md §7.8: the app's own icons move once when their control is pointed at or pressed.
const searchLink = (page: Page) => page.getByRole('link', { name: 'Search', exact: true }).first();

/** Notes every icon that starts to play, with the animation its moving part runs. */
async function notePlays(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(globalThis, { iconPlays: seen });
    new MutationObserver((changes) => {
      for (const { target } of changes) {
        if (!(target instanceof SVGElement) || !target.hasAttribute('data-playing')) continue;
        const moves = target.getAnimations({ subtree: true }).length;
        seen.push(`${target.getAttribute('data-icon-motion')} ${moves > 0 ? 'moves' : 'still'}`);
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-playing'] });
  });
  return () => page.evaluate(() => (globalThis as unknown as { iconPlays: string[] }).iconPlays);
}

async function ready(page: Page, path = '/library'): Promise<Locator> {
  await page.goto(path);
  await expect(searchLink(page)).toBeVisible({ timeout: 30_000 });
  return searchLink(page);
}

test('Given a mouse, When it comes over a place in the sidebar, Then its icon moves once and rests', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const link = await ready(page);
  const plays = await notePlays(page);
  await link.hover();
  await expect.poll(plays).toEqual(['look moves']);
  await expect(link.locator('svg[data-playing]')).toHaveCount(0);
  expect(await plays()).toEqual(['look moves']);
});

test('Given reduced motion, When a control is pointed at and pressed, Then its icon stays still', async ({
  page,
  quickOnboarding,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 800 });
  const link = await ready(page);
  const plays = await notePlays(page);
  await link.hover();
  await link.click();
  await expect(page).toHaveURL(/\/search/);
  expect(await plays()).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('Given a tap on the bottom bar, Then the icon of that place moves', async ({
    page,
    quickOnboarding,
  }) => {
    const link = await ready(page);
    const plays = await notePlays(page);
    await link.tap();
    await expect(page).toHaveURL(/\/search/);
    await expect.poll(plays).toContain('look moves');
  });
});
