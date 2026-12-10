import { expect } from '@playwright/test';

import { test } from './helpers.js';

test('Given completed onboarding, When it is reopened from the Settings hub, Then it starts at step 1', async ({
  page,
  quickOnboarding,
}) => {
  await page.locator('aside').getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: /Onboarding/ }).click();

  await expect(
    page.getByRole('navigation', { name: 'Onboarding steps' }).locator('[aria-current="step"]'),
  ).toHaveText('Welcome', { timeout: 10_000 });
});

test('Given durable local onboarding, When the root opens, Then the app shell paints without landing or a URL change', async ({
  page,
  durableOnboarding,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const paths: string[] = [];
  const documents: string[] = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest()) documents.push(new URL(request.url()).pathname);
  });
  page.on('framenavigated', (frame) => {
    if (frame !== page.mainFrame()) return;
    const path = new URL(frame.url()).pathname;
    // Router hydration may replace the initial history state at the same URL.
    if (paths.at(-1) !== path) paths.push(path);
  });
  const response = await page.goto('/');
  await testInfo.attach('returning-entry', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  expect(response?.request().redirectedFrom()).toBeNull();
  expect(await response?.text()).not.toContain('Start reading locally');
  await expect(page.locator('[data-app-shell]')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open your library' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Start reading locally' })).toHaveCount(0);
  expect(paths).toEqual(['/']);
  expect(documents).toEqual(['/']);
});
