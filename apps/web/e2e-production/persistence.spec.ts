import { expect } from '@playwright/test';

import {
  clickContinue,
  currentPing,
  openOnboarding,
  reloadDurable,
  signInOnLanding,
  test,
  waitForPingQuiet,
} from './helpers.js';

// The account gate (owner decision 6d1280f9) hands a signed-out deep link to the
// landing, so a persistence spec that walks setup signs in first; the gate's own
// redirect is asserted in mobile-hydration.spec.ts. Signing in before setup also
// keeps the reload under test a reload of the same signed-in session.
test.describe.configure({ timeout: 90_000 });

test('Given finished onboarding, When the page reloads, Then setup is not repeated', async ({
  page,
  quickOnboarding,
}) => {
  await reloadDurable(page);
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
});

test('Given the onboarding theme step, When Dark is toggled and the page reloads at once, Then the theme survives', async ({
  page,
}) => {
  await signInOnLanding(page);
  await openOnboarding(page);
  await clickContinue(page);

  const darkToggle = page.getByRole('switch', { name: 'Dark appearance' });
  await darkToggle.click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);

  // The saving indicator clears only when the theme write's own flush settles,
  // so the reload below fires straight after a committed snapshot.
  await expect(darkToggle).toBeEnabled();

  await reloadDurable(page);
  await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled({
    timeout: 20_000,
  });
  // The settings row hydrates a beat after load; a stale row would flip the
  // theme back to light inside that window, so assert once the session is quiet.
  await waitForPingQuiet(page);
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
});

test('Given a quiescent session, When onboarding finishes, Then the write is durable before navigation', async ({
  page,
}) => {
  await signInOnLanding(page);
  await openOnboarding(page);
  await clickContinue(page);
  await clickContinue(page);
  await clickContinue(page);
  await clickContinue(page);

  // Let every prior debounced write settle so the only pending write is the finish.
  await waitForPingQuiet(page);

  const pingBefore = await currentPing(page);
  await page.getByRole('button', { name: 'Finish without provider' }).click();
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });

  // Navigation must not happen until the finish write committed its snapshot.
  const pingAfter = await currentPing(page);
  expect(pingAfter).not.toBe(pingBefore);
});
