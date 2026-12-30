import { expect, type Page } from '@playwright/test';

import {
  clickContinue,
  currentPing,
  finishOnboarding,
  openOnboarding,
  settledBox,
  signInOnLanding,
  test,
  waitForNewPing,
} from './helpers.js';

test.describe.configure({ timeout: 90_000 });
test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });

const ROUTING_COOKIE = 'mangaverse_onboarding';

async function onboardingCookie(page: Page): Promise<string | undefined> {
  const cookies = await page.context().cookies();
  return cookies.find((cookie) => cookie.name === ROUTING_COOKIE)?.value;
}

async function continueSteps(page: Page, times: number): Promise<void> {
  if (times === 0) return;
  await clickContinue(page);
  await continueSteps(page, times - 1);
}

async function openLanguagesStep(page: Page): Promise<void> {
  await signInOnLanding(page);
  await openOnboarding(page);
  await continueSteps(page, 3);
  await expect(page.getByRole('heading', { level: 1, name: 'Languages' })).toBeVisible();
}

test('Given the phone languages step, When Only these languages is chosen and a language added with the combobox, Then the chips survive Continue and Back', async ({
  page,
}) => {
  await openLanguagesStep(page);
  // The onboarding Languages step is flat (book Option A): no "Language and content" card.
  await expect(page.getByRole('heading', { name: 'Language and content' })).toHaveCount(0);
  await page.getByRole('radio', { name: /All languages/ }).click();
  expect(
    await page.getByRole('radio', { name: /All languages/ }).getAttribute('aria-checked'),
  ).toBe('true');
  await page.getByRole('radio', { name: /Only these languages/ }).click();
  const field = page.getByRole('combobox', { name: 'Add a language' });
  await expect(field).toBeVisible();
  await expect(page.locator('[data-slot="combobox-chip"]').first()).toContainText('English');

  await field.click();
  await field.fill('Japanese');
  const sheet = page.locator('[data-presentation="sheet"]');
  await expect(page.getByRole('option', { name: /Japanese/ })).toBeVisible();
  await settledBox(sheet);
  await page.getByRole('option', { name: /Japanese/ }).click();
  await expect(page.locator('[data-slot="combobox-chip"]')).toHaveCount(2);
  await expect(field).toBeFocused();
  // The sheet stays for another language until Done.
  await sheet.getByRole('button', { name: 'Done' }).tap();
  await expect(sheet).toHaveCount(0);

  await page.getByRole('button', { name: 'Continue', exact: true }).tap();
  await expect(page.getByRole('heading', { level: 1, name: 'Shops' })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Languages' })).toBeVisible();
  await expect(page.locator('[data-slot="combobox-chip"]')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Remove Japanese' })).toBeVisible();
});

test('Given the phone languages step, When the last language is removed, Then an error shows and Continue is blocked with focus on the field', async ({
  page,
}) => {
  await openLanguagesStep(page);
  await page.getByRole('radio', { name: /Only these languages/ }).click();
  await page.getByRole('button', { name: 'Remove English' }).click();
  await expect(
    page.getByText('Choose at least one language, or pick All languages.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).tap();
  await expect(page.getByRole('heading', { level: 1, name: 'Languages' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Add a language' })).toBeFocused();
});

test('Given the phone languages step, When the explicit-content switch is toggled, Then it keeps focus while the setting saves', async ({
  page,
}) => {
  await openLanguagesStep(page);
  const toggle = page.getByRole('switch', { name: 'Show mature content' });
  await expect(toggle).toBeEnabled();
  const before = await toggle.getAttribute('aria-checked');
  const firstPing = await currentPing(page);
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).not.toHaveAttribute('aria-checked', before ?? '');
  await waitForNewPing(page, firstPing);
  await expect(toggle).toBeFocused();
  await expect(toggle).toBeEnabled();

  const secondPing = await currentPing(page);
  await page.keyboard.press('Space');
  await waitForNewPing(page, secondPing);
  await expect(toggle).toHaveAttribute('aria-checked', before ?? '');
  await expect(toggle).toBeFocused();
});

test('Given the phone appearance step, When a theme tile and Dark are chosen, Then the app re-themes live and Hanko Pop can be reset', async ({
  page,
}) => {
  await signInOnLanding(page);
  await openOnboarding(page);
  await clickContinue(page);
  await expect(page.getByRole('heading', { name: 'Make it yours' })).toBeVisible();
  const tiles = page.getByRole('button', { name: /^Select .+ theme$/ });
  await expect(tiles).toHaveCount(7);
  await expect(page.getByRole('button', { name: 'Select Hanko Pop theme' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('radio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await page.getByRole('button', { name: 'Select Mecha Draft theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-pet', 'kiko');
  await page.getByRole('button', { name: 'Reset to Hanko Pop' }).click();
  await expect(page.getByRole('button', { name: 'Select Hanko Pop theme' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('Given the phone sources step, When MangaDex is the only installed source, Then Ready shows and Continue always works', async ({
  page,
}) => {
  await signInOnLanding(page);
  await openOnboarding(page);
  await continueSteps(page, 4);
  await expect(page.getByRole('heading', { level: 1, name: 'Shops' })).toBeVisible();
  await expect(page.getByText('MangaDex').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a community source…' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: "You're all set" })).toBeVisible();
});

test('Given a fresh phone, When setup is finished, Then the library paints with no welcome frame or bounce back into setup', async ({
  page,
}) => {
  await signInOnLanding(page, '/library');
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 30_000 });
  await continueSteps(page, 5);
  await expect(page.getByRole('heading', { name: "You're all set" })).toBeVisible();
  await page.getByRole('button', { name: 'Open Library' }).click();
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
  await expect(page.locator('main#main-content')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible({
    timeout: 20_000,
  });
  expect(await onboardingCookie(page)).toBe('done');
});

test('Given a fresh phone, When setup is completed (with no skip action), Then the library paints once with no bounce back into setup', async ({
  page,
}) => {
  await signInOnLanding(page);
  await openOnboarding(page);
  await expect(page.getByRole('button', { name: /skip/i })).toHaveCount(0);
  await finishOnboarding(page);
  await expect(page.locator('main#main-content')).toBeVisible();
  await page.waitForTimeout(600);
  await expect(page).toHaveURL(/\/library$/);
  expect(await onboardingCookie(page)).toBe('done');
});

test('Given the phone wizard on a short viewport, When scrolling, Then step content never hides under the sticky footer and the footer buttons stay hittable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 393, height: 520 });
  await signInOnLanding(page);
  await openOnboarding(page);
  const wizard = page.getByRole('region', { name: 'Onboarding', exact: true });
  const bar = page.locator('[data-onboarding-footer]');
  await expect(bar).toBeVisible();

  for (const step of ['Welcome to MangaVerse', 'Make it yours'] as const) {
    if (step === 'Make it yours') await clickContinue(page);
    await expect(wizard.getByRole('heading', { name: step })).toBeVisible();
    const scrollResult = await wizard
      .getByRole('heading', { level: 1 })
      .evaluate(async (heading) => {
        let scrollport = heading.parentElement;
        while (scrollport && !/auto|scroll/.test(getComputedStyle(scrollport).overflowY)) {
          scrollport = scrollport.parentElement;
        }
        if (!scrollport) throw new Error('Wizard scrollport is missing');
        scrollport.scrollTop = scrollport.scrollHeight - scrollport.clientHeight;
        await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
        const content = wizardContent();
        function wizardContent() {
          return document.querySelector('[data-onboarding-step-content]');
        }
        const contentBox = content?.getBoundingClientRect();
        const barBox = document.querySelector('[data-onboarding-footer]')?.getBoundingClientRect();
        return {
          scrolled: scrollport.scrollTop,
          contentBottom: contentBox?.bottom ?? Number.NaN,
          barTop: barBox?.top ?? Number.NaN,
        };
      });
    if (step === 'Make it yours') expect(scrollResult.scrolled).toBeGreaterThan(0);
    expect(scrollResult.contentBottom).toBeLessThanOrEqual(scrollResult.barTop + 1);
  }

  const primary = page.getByRole('button', { name: 'Continue', exact: true });
  await expect(primary).toBeInViewport();
  await expect(primary).toBeEnabled();
  await expect(bar.locator('button', { hasText: 'Continue' })).toBeVisible();
  // Required setup: there is no skip button anywhere in the wizard footer.
  await expect(bar.getByRole('button', { name: /skip/i })).toHaveCount(0);
});

test('Given the phone wizard, When Continue or Back is pressed, Then exactly one heading paints and focus moves to the new heading', async ({
  page,
}) => {
  await signInOnLanding(page);
  await openOnboarding(page);
  const wizard = page.getByRole('region', { name: 'Onboarding', exact: true });
  await expect(wizard.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeVisible();
  await page.getByRole('button', { name: 'Get started', exact: true }).click();
  await expect(wizard.getByRole('heading', { name: 'Make it yours' })).toBeVisible();
  await expect(wizard.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(wizard.getByRole('heading', { level: 1 })).toBeFocused();
  await expect(page.locator('section[aria-label="Onboarding"] output')).toContainText(
    'Step 2 of 6: Appearance',
  );
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(wizard.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeVisible();
  await expect(wizard.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(wizard.getByRole('heading', { level: 1 })).toBeFocused();
});
