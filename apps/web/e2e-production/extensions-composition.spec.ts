import { expect, type Page } from '@playwright/test';

import { test } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

// Master-detail (proposal §3.5): the index renders the provider NavList and a
// detail summary side by side; the child route renders the full provider
// detail in the same right-hand pane at desktop widths.
const providerNav = (page: Page) => page.getByRole('navigation', { name: 'Installed providers' });
const providerDetails = (page: Page) => page.getByRole('region', { name: 'Provider details' });
const detailSummary = (page: Page) => page.getByTestId('provider-detail-summary');

test('Given the extensions list, When a provider opens and history moves, Then each route renders its own composition', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/extensions');
  await expect(page.getByRole('region', { name: 'Extensions' })).toBeVisible({ timeout: 20_000 });
  await expect(providerNav(page).getByRole('button', { name: /MangaDex/ })).toBeVisible({
    timeout: 20_000,
  });
  await expect(detailSummary(page)).toBeVisible();
  await expect(providerDetails(page)).toHaveCount(0);

  await providerNav(page)
    .getByRole('button', { name: /MangaDex/ })
    .click();
  // The route's search schema serializes install=false, so match the pathname.
  await expect(page).toHaveURL((url) => url.pathname === '/extensions/mangadex', {
    timeout: 20_000,
  });
  await expect(providerDetails(page)).toHaveCount(1, { timeout: 20_000 });
  await expect(providerNav(page)).toBeVisible();
  await expect(detailSummary(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'MangaDex', exact: true })).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1, name: 'Extensions' })).toHaveCount(0);

  await page.goBack();
  await expect(page).toHaveURL((url) => url.pathname === '/extensions', { timeout: 20_000 });
  await expect(page.getByRole('heading', { level: 1, name: 'Extensions' })).toHaveCount(1);
  await expect(detailSummary(page)).toBeVisible({ timeout: 20_000 });
  await expect(providerDetails(page)).toHaveCount(0);

  await page.goForward();
  await expect(page).toHaveURL((url) => url.pathname === '/extensions/mangadex', {
    timeout: 20_000,
  });
  await expect(providerDetails(page)).toHaveCount(1, { timeout: 20_000 });
  await expect(detailSummary(page)).toHaveCount(0);
});

test('Given ?install=1, When the extensions route renders, Then the list stays and the install dialog opens', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/extensions?install=1');
  // The open modal marks the page aria-hidden, so role locators see nothing
  // outside the dialog: locate the list itself to prove it still rendered.
  const list = page.locator('section[aria-label="Extensions"]');
  await expect(list).toBeVisible({ timeout: 20_000 });
  await expect(providerNav(page).getByText('MangaDex', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Install provider' })).toBeVisible({
    timeout: 20_000,
  });
});
