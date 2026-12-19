import { expect, type Page } from '@playwright/test';

import { test } from './helpers.js';

/**
 * Onboarding is first-run only (owner-approved Option A, Focused Flow): there is
 * no replay. A finished profile visiting /onboarding is sent to the library once,
 * with replace, and paints no welcome frame outside the onboarding route.
 */
test.describe.configure({ timeout: 90_000 });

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
      const welcome = document.querySelector('[data-onboarding-fallback]') !== null;
      frames.push({ path, welcomeOutsideSetup: welcome });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

test('Given completed onboarding, When /onboarding is opened directly, Then it redirects once to the library with no replay', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installFrameSampler(page);
  const documents: string[] = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest()) documents.push(new URL(request.url()).pathname);
  });

  await page.goto('/onboarding', { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/library$/, { timeout: 30_000 });
  await expect(page.locator('main#main-content')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await page.waitForTimeout(600);

  const frames = await page.evaluate(() => window.mvFrames ?? []);
  expect(frames.filter((frame) => frame.welcomeOutsideSetup)).toEqual([]);
  expect(documents).toEqual(['/onboarding']);
  // The redirect replaces the entry, so Back does not return to the wizard.
  await page.goBack();
  await expect(page).not.toHaveURL(/\/onboarding$/);
});

test('Given completed onboarding, When Settings opens, Then there is no onboarding replay entry', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/settings', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole('button', { name: /Onboarding/ })).toHaveCount(0);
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
