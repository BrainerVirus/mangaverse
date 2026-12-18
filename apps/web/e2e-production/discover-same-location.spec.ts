import { expect } from '@playwright/test';
import { test } from './helpers.js';

test.describe.configure({ timeout: 120_000 });

/**
 * The owner's crash on the served static shell: a second click on Discover is a same-location
 * navigation, which reruns the root loader. The root loader called `/_serverFn`, the SPA fallback
 * answered with `index.html`, and the root document threw; the root error page then stayed on
 * every route. The SSR server answers `/_serverFn` itself, so this spec only reproduced the crash
 * when served from `dist/static-shell/public` (`build:web-static`, then
 * `E2E_SKIP_BUILD=1 E2E_WEB_SERVER_COMMAND='npx wrangler@4 pages dev dist/static-shell/public --port $PORT'`);
 * on both servers it proves that repeated Discover clicks and a trip back to Library keep the app.
 */
test('Given Discover is open, When Discover is clicked again and again, Then the app keeps working', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => {
    // The static shell's first-load hydration mismatch (React #418) predates this crash and
    // happens before any click; it is tracked on its own.
    if (!error.message.includes('#418')) pageErrors.push(error.message);
  });
  await page.goto('/library');
  const discover = page.getByRole('link', { name: 'Discover' }).first();
  await expect(discover).toBeVisible({ timeout: 30_000 });

  for (let index = 0; index < 4; index += 1) {
    await discover.click();
    await expect(page.getByRole('heading', { name: 'Discover', level: 1 })).toBeVisible();
  }
  await expect(page.getByText('Something went wrong')).toHaveCount(0);

  await page.getByRole('link', { name: 'Library' }).first().click();
  await expect(page).toHaveURL(/\/library/);
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible();
  await expect(page.getByText('Something went wrong')).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});
