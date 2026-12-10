import { expect, type Page } from '@playwright/test';

import { clickContinue, currentPing, reloadDurable, test, waitForNewPing } from './helpers.js';

/**
 * Onboarding replay from Settings on a phone. A replay starts at step 1 for an
 * already-onboarded profile; it must never demote that profile, so leaving the
 * replay (back, or a later launch) shows the app and never the first-run
 * welcome surface or a redirect into setup.
 *
 * The frame sampler records, on every animation frame, the path and whether
 * the welcome surface (the gate's first-run fallback) is painted outside
 * /onboarding. One such frame is the flash these tests guard against.
 */
const PIXEL_7 = {
  viewport: { width: 412, height: 839 },
  userAgent:
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  deviceScaleFactor: 2.625,
  isMobile: true,
  hasTouch: true,
} as const;

test.describe.configure({ timeout: 90_000 });
test.use(PIXEL_7);

interface Frame {
  readonly path: string;
  readonly welcomeOutsideSetup: boolean;
}

declare global {
  interface Window {
    mvFrames?: Frame[];
  }
}

async function installFrameSampler(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const frames: Frame[] = [];
    window.mvFrames = frames;
    const sample = () => {
      const path = location.pathname;
      // The gate's first-run fallback, not the onboarding route itself: that
      // one legitimately stays painted while the next lazy route loads.
      const welcome = document.querySelector('[data-onboarding-fallback]') !== null;
      frames.push({ path, welcomeOutsideSetup: welcome });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

async function framesSince(page: Page, start: number): Promise<Frame[]> {
  return page.evaluate((from) => (window.mvFrames ?? []).slice(from), start);
}

async function frameCount(page: Page): Promise<number> {
  return page.evaluate(() => window.mvFrames?.length ?? 0);
}

/** Presses Continue `times` times, one step after another. */
async function continueSteps(page: Page, times: number): Promise<void> {
  if (times === 0) return;
  await clickContinue(page);
  await continueSteps(page, times - 1);
}

async function onboardingCookie(page: Page): Promise<string | undefined> {
  const cookies = await page.context().cookies();
  return cookies.find((cookie) => cookie.name === 'mangaverse_onboarding')?.value;
}

async function openReplayFromSettings(page: Page): Promise<void> {
  await page.goto('/settings', { waitUntil: 'domcontentloaded' });
  const row = page.getByRole('button', { name: /Onboarding/ });
  // The SSR row can be visible before React handles its click. Retry setup
  // only while still in Settings, like the command-palette hydration helper.
  await expect(async () => {
    if (/^\/settings\/?$/.test(new URL(page.url()).pathname)) {
      await row.click({ timeout: 2_000 });
    }
    await expect(page).toHaveURL(/\/onboarding$/, { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  await expect(
    page.getByRole('navigation', { name: 'Onboarding steps' }).locator('[aria-current="step"]'),
  ).toHaveText('Welcome', { timeout: 15_000 });
}

test('Given an onboarded phone, When a replay is opened and left with Back, Then Settings returns without a welcome frame and the hint stays done', async ({
  page,
  durableOnboarding,
}) => {
  await installFrameSampler(page);
  await openReplayFromSettings(page);
  const start = await frameCount(page);

  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('button', { name: /Onboarding/ })).toBeVisible();
  // Let the gate's refetches and cookie write settle before reading frames.
  await page.waitForTimeout(800);

  const frames = await framesSince(page, start);
  expect(frames.filter((frame) => frame.welcomeOutsideSetup)).toEqual([]);
  expect(await onboardingCookie(page)).toBe('done');
});

test('Given an onboarded phone, When a replay advances a step and the app relaunches, Then it opens the library, not setup', async ({
  page,
  durableOnboarding,
}) => {
  await installFrameSampler(page);
  await openReplayFromSettings(page);
  await clickContinue(page);
  await expect(
    page.getByRole('navigation', { name: 'Onboarding steps' }).locator('[aria-current="step"]'),
  ).not.toHaveText('Welcome');

  // Leaving the replay mid-way in this session keeps the app on screen.
  const start = await frameCount(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('button', { name: /Onboarding/ })).toBeVisible();
  await page.waitForTimeout(800);
  expect((await framesSince(page, start)).filter((frame) => frame.welcomeOutsideSetup)).toEqual([]);

  // A later launch: the profile is still onboarded.
  await page.goto('/library', { waitUntil: 'domcontentloaded' });
  await reloadDurable(page);
  await expect(page.locator('main#main-content')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await expect(page).toHaveURL(/\/library/);
  const relaunch = await framesSince(page, 0);
  expect(relaunch.filter((frame) => frame.welcomeOutsideSetup)).toEqual([]);
  expect(relaunch.some((frame) => frame.path.startsWith('/onboarding'))).toBe(false);
});

async function openPreferencesStep(page: Page): Promise<void> {
  await page.goto('/onboarding', { waitUntil: 'domcontentloaded' });
  await continueSteps(page, 3);
  await expect(page.getByRole('heading', { name: 'Language and content' })).toBeVisible();
}

test('Given the phone preferences step, When content languages are typed, Then the field keeps focus and every character', async ({
  page,
}) => {
  await openPreferencesStep(page);
  const field = page.getByLabel('Preferred content languages');
  await field.click();
  await field.press('ControlOrMeta+a');
  await field.pressSequentially('en, ja, es', { delay: 60 });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('en, ja, es');

  // Tapping Continue straight from the field commits the list (blur) and the
  // same tap still advances; the list survives the next step and back.
  await page.getByRole('button', { name: 'Continue', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Language and content' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByLabel('Preferred content languages')).toHaveValue('en, ja, es');
});

test('Given the phone preferences step, When the explicit-content switch is toggled, Then it keeps focus while the setting saves', async ({
  page,
}) => {
  await openPreferencesStep(page);
  const toggle = page.getByRole('switch', { name: 'Allow explicit content' });
  await expect(toggle).toBeEnabled();
  const before = await toggle.getAttribute('aria-checked');
  const firstPing = await currentPing(page);
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).not.toHaveAttribute('aria-checked', before ?? '');
  await waitForNewPing(page, firstPing);
  await expect(toggle).toBeFocused();
  await expect(toggle).toBeEnabled();

  // The focused control can be toggled again once the first save settles.
  const secondPing = await currentPing(page);
  await page.keyboard.press('Space');
  await waitForNewPing(page, secondPing);
  await expect(toggle).toHaveAttribute('aria-checked', before ?? '');
  await expect(toggle).toBeFocused();
});

test('Given a fresh phone, When setup is finished, Then the library paints with no welcome frame or bounce back into setup', async ({
  page,
}) => {
  await installFrameSampler(page);
  await page.goto('/library', { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 30_000 });
  await continueSteps(page, 4);
  const start = await frameCount(page);

  await page.getByRole('button', { name: 'Finish without provider' }).click();
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
  await expect(page.locator('main#main-content')).toBeVisible();
  await page.waitForTimeout(1500);

  const frames = await framesSince(page, start);
  const afterLeave = frames.slice(frames.findIndex((frame) => frame.path === '/library'));
  expect(afterLeave.filter((frame) => frame.welcomeOutsideSetup)).toEqual([]);
  expect(afterLeave.some((frame) => frame.path.startsWith('/onboarding'))).toBe(false);
  expect(await onboardingCookie(page)).toBe('done');
});

test('Given an onboarded phone whose routing cookie is gone, When /library loads, Then the shell replaces the welcome once and never returns to it or setup', async ({
  page,
  durableOnboarding,
}) => {
  // Cookies blocked or cleared: the server cannot know setup finished, so it
  // renders the welcome; the database must then settle on the app for good.
  await page.context().clearCookies();
  await installFrameSampler(page);
  await page.goto('/library', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('main#main-content')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-onboarding-fallback]')).toHaveCount(0, { timeout: 30_000 });
  await page.waitForTimeout(1500);

  const frames = await framesSince(page, 0);
  // The welcome may paint once, from the server, as one unbroken run of frames.
  const welcomeRuns = frames.filter(
    (frame, index) => frame.welcomeOutsideSetup && !frames[index - 1]?.welcomeOutsideSetup,
  ).length;
  expect(welcomeRuns).toBeLessThanOrEqual(1);
  expect(frames.at(-1)?.welcomeOutsideSetup).toBe(false);
  expect(frames.some((frame) => frame.path.startsWith('/onboarding'))).toBe(false);
  await expect(page).toHaveURL(/\/library/);
  expect(await onboardingCookie(page)).toBe('done');
});

test('Given an onboarded phone mid-replay, When Skip is pressed, Then the library paints once with no welcome frame or bounce back', async ({
  page,
  durableOnboarding,
}) => {
  await installFrameSampler(page);
  await openReplayFromSettings(page);
  const start = await frameCount(page);

  await page.getByRole('button', { name: /Skip/ }).first().click();
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
  await page.waitForTimeout(1500);

  const frames = await framesSince(page, start);
  const afterLeave = frames.slice(frames.findIndex((frame) => frame.path === '/library'));
  expect(afterLeave.filter((frame) => frame.welcomeOutsideSetup)).toEqual([]);
  expect(afterLeave.some((frame) => frame.path.startsWith('/onboarding'))).toBe(false);
  expect(await onboardingCookie(page)).toBe('done');
});
