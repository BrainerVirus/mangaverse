import { expect } from '@playwright/test';

import { test } from './helpers.js';

test('Given completed onboarding, When it is reopened from the Settings hub, Then it starts at step 1', async ({
  page,
  quickOnboarding,
}) => {
  await page
    .locator('aside:not([data-tablet-rail])')
    .getByRole('link', { name: 'Settings', exact: true })
    .click();
  await page.getByRole('button', { name: /Onboarding/ }).click();

  await expect(
    page.getByRole('navigation', { name: 'Onboarding steps' }).locator('[aria-current="step"]'),
  ).toHaveText('Welcome', { timeout: 10_000 });
});

test('Given durable onboarding and a saved session, When the root opens, Then the landing hands over to the library once with no second document', async ({
  page,
  durableOnboarding,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const documents: string[] = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest()) documents.push(new URL(request.url()).pathname);
  });
  const response = await page.goto('/');
  await testInfo.attach('returning-entry', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  expect(response?.request().redirectedFrom()).toBeNull();
  await expect(page.locator('[data-app-shell]')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole('link', { name: 'Start reading locally' })).toHaveCount(0);
  await expect(page).toHaveURL(/\/library$/);
  expect(documents).toEqual(['/']);
});
