import { expect } from '@playwright/test';

import { test } from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

test.describe.configure({ timeout: 120_000 });

test('Given a signed-in session, When Check connection runs offline, Then it says so inline and never blames the provider', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  // Fail the provider call first. TanStack Query pauses queries while the page
  // is offline, so the failure is produced online and the browser is taken
  // offline before the check, which is the state the web probe reads.
  await routeMangaDex(page, 'all', (route) => route.abort('failed'));

  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  // The shared fixture signs in through the account gate, so the provider failure
  // below is the genuine signed-in row that owns the Check connection control.
  await page.goto('/search');
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'MangaDex' })).toBeVisible();

  await searchbox.fill('berserk');
  await expect(page.getByText(/provider search unavailable/i)).toBeVisible({ timeout: 30_000 });

  await page.context().setOffline(true);
  const check = page.getByRole('button', { name: 'Check connection' });
  await expect(check).toBeVisible();
  await check.click();

  // The web probe is offline, so the combined report says offline, announces it,
  // and offers no DNS or VPN advice it cannot verify.
  await expect(page.getByText("You're offline. Reconnect and try again.")).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: "You're offline." })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change DNS resolver' })).toHaveCount(0);
  await expect(page.getByText(/try a vpn/i)).toHaveCount(0);

  await page.context().setOffline(false);
});
