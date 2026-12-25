import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, type TestInfo } from '@playwright/test';

import {
  E2E_ACCOUNT_EMAIL,
  mockSupabaseSignIn,
  stubCapableHardware,
  test,
  waitForPingQuiet,
} from './helpers.js';

/**
 * Landing & sign-in Option A — Hero + Action Card on the real production build:
 * top-aligned hero + one action Card, the focused email-code gate, container-query
 * OTP/recovery layout, invalid/server-error states and the upload preview footer.
 */
test.describe.configure({ timeout: 240_000 });

const SHOT_DIR = process.env.LANDING_SHOT_DIR;
if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true });

const LONG_EMAIL = 'mika.tanabe.reading-list+mangaverse-sync@very-long-example-mailhost.co.jp';

const THEMES = {
  'hanko-pop': 'dela-gothic-one',
  'sumi-glass': 'cormorant-garamond',
  'neon-yatai': 'chakra-petch',
} as const;

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const path = join(SHOT_DIR ?? testInfo.outputDir, `${name}.png`);
  await page.screenshot({ path });
  if (SHOT_DIR) await testInfo.attach(name, { path, contentType: 'image/png' });
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

async function expectNoOverflow(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `${label}: document horizontal overflow`).toBeLessThanOrEqual(1);
}

/**
 * The box of a locator once its first-paint rise (a ~200ms GSAP translate) has settled:
 * two reads 150ms apart agree, so geometry baselines never capture a mid-rise offset.
 */
async function settledBox(locator: ReturnType<Page['locator']>) {
  let previous: { x: number; y: number; width: number; height: number } | null = null;
  await expect
    .poll(
      async () => {
        const box = await locator.boundingBox();
        const stable =
          box !== null &&
          previous !== null &&
          Math.abs(box.x - previous.x) < 0.01 &&
          Math.abs(box.y - previous.y) < 0.01;
        previous = box;
        return stable;
      },
      { timeout: 5_000, intervals: [150] },
    )
    .toBe(true);
  return locator.boundingBox();
}

/** Waits until a drawer's entry motion has settled at the bottom edge. */
async function expectDrawerSettled(page: Page, dialog: ReturnType<Page['getByRole']>) {
  const height = page.viewportSize()!.height;
  await expect
    .poll(
      async () => {
        const box = await dialog.boundingBox();
        return box === null ? Number.POSITIVE_INFINITY : Math.round(box.y + box.height);
      },
      { timeout: 5_000 },
    )
    .toBeLessThanOrEqual(height);
  const box = await dialog.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  return box!;
}

/**
 * Drives the email step through invalid format, server failure and success, then
 * the code step through rejected code and the upload preview, capturing the
 * geometry invariants at each step.
 */
async function driveLandingStates(
  page: Page,
  testInfo: TestInfo,
  width: number,
  themeName: string,
  theme?: { readonly themeId: keyof typeof THEMES; readonly dark: boolean },
): Promise<void> {
  const errors = collectErrors(page);
  await stubCapableHardware(page);
  await mockSupabaseSignIn(page);

  // One failing OTP request, then the mock's normal success: the server-error Alert.
  let otpAttempts = 0;
  await page.route(
    (url) => url.hostname === 'supabase.e2e.test',
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/auth/v1/otp') {
        otpAttempts += 1;
        if (otpAttempts === 1) {
          return route.fulfill({
            status: 503,
            headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
            body: JSON.stringify({ message: 'unavailable' }),
          });
        }
      }
      return route.fallback();
    },
  );

  await page.goto('/');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Your manga shelf, everywhere you read.' }),
  ).toBeVisible();
  if (theme !== undefined) {
    await expect(page.locator('html')).toHaveAttribute('data-display-font', THEMES[theme.themeId]);
    await expect(page.locator('html')).toHaveClass(theme.dark ? /\bdark\b/ : /\blight\b/);
  }
  const email = page.getByLabel('Email');
  await expect(email).toBeVisible({ timeout: 20_000 });
  // Hosted gate opens straight into sign-in, without hijacking focus or showing local-only.
  await expect(email).not.toBeFocused();
  await expect(page.getByRole('link', { name: 'Start reading locally' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Sign in if invited' })).toHaveCount(0);
  await expect(page.locator('[data-landing-panel]')).toHaveCount(1);

  const heading = page.getByRole('heading', {
    level: 1,
    name: 'Your manga shelf, everywhere you read.',
  });
  const heroBox = await settledBox(heading);
  const panelBox = await settledBox(page.locator('[data-landing-panel]'));
  expect(heroBox).not.toBeNull();
  expect(panelBox).not.toBeNull();
  // Nothing moves after the rise settles (no layout jump while the email step idles).
  await page.waitForTimeout(400);
  expect((await heading.boundingBox())!.y).toBe(heroBox!.y);
  // Top-aligned, not vertically centred; the hero starts in the upper half.
  expect(heroBox!.y).toBeLessThan(420);
  if (width >= 1100) {
    expect(panelBox!.x).toBeGreaterThan(heroBox!.x + 100);
    // DESIGN.md §7.9: 440px, growing to 32% of a wide window.
    const panelWidth = Math.max(440, width * 0.32);
    expect(Math.abs(panelBox!.width - panelWidth)).toBeLessThanOrEqual(2);
  } else {
    expect(panelBox!.y).toBeGreaterThan(heroBox!.y + 20);
    expect(panelBox!.width).toBeLessThanOrEqual(520);
  }
  await expectNoOverflow(page, `${themeName} ${width} email`);
  await shot(page, testInfo, `${themeName}-${width}-1-email`);

  // Invalid format: inline error under the field; the hero never moves.
  await email.fill('not-an-email');
  await page.getByRole('button', { name: 'Email me a code', exact: true }).click();
  await expect(page.getByText('Enter a valid email address, like name@example.com.')).toBeVisible();
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  expect((await heading.boundingBox())!.y).toBeCloseTo(heroBox!.y, 0);
  await shot(page, testInfo, `${themeName}-${width}-2-email-invalid`);

  // Server request failure: destructive compact Alert, hero fixed, then retry works.
  await email.fill(E2E_ACCOUNT_EMAIL);
  await page.getByRole('button', { name: 'Email me a code', exact: true }).click();
  const requestAlert = page.getByRole('alert');
  await expect(requestAlert).toBeVisible({ timeout: 20_000 });
  await expect(requestAlert).toHaveAttribute('data-alert', '');
  expect((await heading.boundingBox())!.y).toBeCloseTo(heroBox!.y, 0);
  await shot(page, testInfo, `${themeName}-${width}-3-request-failed`);

  await expect(requestAlert).toContainText("Couldn't reach the sign-in service");
  await expect(requestAlert).toContainText(
    'Check your connection, then try again. Nothing was sent.',
  );
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  const code = page.getByLabel('One-time code');
  await expect(code).toBeVisible({ timeout: 20_000 });
  await expect(code).toBeFocused();
  await expect(page.getByRole('heading', { level: 2, name: 'Check your email' })).toBeVisible();
  await expect(page.getByText('It expires in 10 minutes.')).toBeVisible();
  // Password input is 6 equal slots in one row, never wrapped, inside the panel.
  const slotBoxes = await page.locator('[data-slot="otp-input-slot"]').evaluateAll((slots) =>
    slots.map((slot) => {
      const rect = slot.getBoundingClientRect();
      return { top: rect.top, left: rect.left, right: rect.right, width: rect.width };
    }),
  );
  expect(slotBoxes).toHaveLength(6);
  const firstTop = slotBoxes[0]!.top;
  for (const box of slotBoxes) {
    expect(Math.abs(box.top - firstTop)).toBeLessThanOrEqual(1);
    expect(box.left).toBeGreaterThanOrEqual(panelBox!.x + 19);
    expect(box.right).toBeLessThanOrEqual(panelBox!.x + panelBox!.width - 19);
    expect(box.width).toBeGreaterThanOrEqual(28);
  }
  // Recovery row: 2-up on desktop/tablet containers (>=380px), stacked on phones.
  const change = page.getByRole('button', { name: 'Use a different email' });
  const resend = page.getByRole('button', { name: 'Resend code' });
  const verify = page.getByRole('button', { name: 'Verify code' });
  const [changeBox, resendBox, verifyBox, panelBox2] = await Promise.all([
    change.boundingBox(),
    resend.boundingBox(),
    verify.boundingBox(),
    page.locator('[data-landing-panel]').boundingBox(),
  ]);
  expect(changeBox).not.toBeNull();
  expect(resendBox).not.toBeNull();
  expect(verifyBox).not.toBeNull();
  // Verify is the first action, filling the card interior inside its border and padding.
  expect(verifyBox!.y).toBeLessThan(changeBox!.y);
  expect(verifyBox!.width).toBeGreaterThanOrEqual(panelBox2!.width - 56);
  if (width === 390) {
    expect(changeBox!.y).toBeLessThan(resendBox!.y);
  } else {
    expect(Math.abs(changeBox!.y - resendBox!.y)).toBeLessThanOrEqual(1);
  }
  expect((await heading.boundingBox())!.y).toBeCloseTo(heroBox!.y, 0);
  await expectNoOverflow(page, `${themeName} ${width} code`);
  await shot(page, testInfo, `${themeName}-${width}-4-code`);

  // A rejected code marks every slot invalid and shows the server error Alert.
  await code.fill('000000');
  await expect(page.getByRole('alert')).toContainText(/code|expired|invalid/i, {
    timeout: 20_000,
  });
  await expect(code).toHaveAttribute('aria-invalid', 'true');
  await expect(code).toBeVisible();
  const invalidSlot = page.locator('[data-slot="otp-input-slot"]').first();
  await expect(invalidSlot).toHaveAttribute('data-filled', /.*/);
  await expect
    .poll(() =>
      invalidSlot.evaluate((slot) => {
        const probe = document.createElement('span');
        probe.style.color = 'var(--destructive)';
        document.body.append(probe);
        const destructive = getComputedStyle(probe).color;
        probe.remove();
        const style = getComputedStyle(slot);
        return style.borderColor === destructive && style.color === destructive;
      }),
    )
    .toBe(true);
  await expect(code).toHaveAccessibleDescription(/It expires in 10 minutes/);
  expect((await heading.boundingBox())!.y).toBeCloseTo(heroBox!.y, 0);
  await shot(page, testInfo, `${themeName}-${width}-5-code-invalid`);

  // The right code opens the upload preview; the long email wraps in the description
  // and the short Upload library action stays inset and unbroken.
  await code.fill('123456');
  const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  const description = preview.getByText(/These rows will be added to/);
  await expect(description).toContainText(E2E_ACCOUNT_EMAIL);
  await expect(description).toHaveClass(/wrap-anywhere/);
  const previewBox = await expectDrawerSettled(page, preview);
  expect(previewBox.x).toBeGreaterThanOrEqual(0);
  expect(previewBox.x + previewBox.width).toBeLessThanOrEqual(width);
  const buttons = preview.locator('[data-slot="dialog-footer"]').getByRole('button');
  await expect(buttons).toHaveCount(3);
  const buttonBoxes = await buttons.evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return { top: rect.top, left: rect.left, right: rect.right };
    }),
  );
  for (const box of buttonBoxes) {
    expect(box.left).toBeGreaterThanOrEqual(previewBox!.x + 23);
    expect(box.right).toBeLessThanOrEqual(previewBox!.x + previewBox!.width - 23);
  }
  if (width < 600) {
    // Phone drawer col-reverse: Upload library, Keep local only, Cancel.
    expect(buttonBoxes[2]!.top).toBeLessThan(buttonBoxes[1]!.top);
    expect(buttonBoxes[1]!.top).toBeLessThan(buttonBoxes[0]!.top);
  }
  await expectNoOverflow(page, `${themeName} ${width} upload dialog`);
  await shot(page, testInfo, `${themeName}-${width}-6-upload-dialog`);
  expect(errors).toEqual([]);
}

for (const viewport of [
  { name: 'phone-390', width: 390, height: 844 },
  { name: 'tablet-834', width: 834, height: 1112 },
  { name: 'desktop-1440', width: 1440, height: 900 },
] as const) {
  test(`Given the landing at ${viewport.width}px, Then the hero stays top-aligned across email and code states and the OTP row never wraps`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await driveLandingStates(page, testInfo, viewport.width, 'hanko-pop-light');
  });
}

test('Given a 1440px landing resized down to 600px, Then only the desktop screen class moves the card beside the hero and no button overflows', async ({
  page,
}) => {
  await stubCapableHardware(page);
  await mockSupabaseSignIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const email = page.getByLabel('Email');
  await expect(email).toBeVisible({ timeout: 20_000 });
  const heading = page.getByRole('heading', {
    level: 1,
    name: 'Your manga shelf, everywhere you read.',
  });

  const geometry = async () => {
    const hero = await heading.boundingBox();
    const panel = await page.locator('[data-landing-panel]').boundingBox();
    return { hero: hero!, panel: panel! };
  };
  let box = await geometry();
  expect(box.panel.x).toBeGreaterThan(box.hero.x + 100);
  for (const width of [1100, 1099, 900, 700, 640, 600] as const) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoOverflow(page, `resize ${width}`);
    box = await geometry();
    if (width >= 1100) {
      expect(box.panel.x).toBeGreaterThan(box.hero.x + 100);
    } else {
      // Below the desktop class the card stacks under the hero, including across the
      // old 640px sm: breakpoint (no arbitrary flex-row flip).
      expect(box.panel.y).toBeGreaterThan(box.hero.y + 20);
      expect(Math.abs(box.panel.x - (width - box.panel.x - box.panel.width))).toBeLessThanOrEqual(
        2,
      );
    }
    const send = await page
      .getByRole('button', { name: 'Email me a code', exact: true })
      .boundingBox();
    expect(send!.x).toBeGreaterThanOrEqual(0);
    expect(send!.x + send!.width).toBeLessThanOrEqual(width);
  }
});

const THEME_MODES = [
  {
    themeId: 'hanko-pop' as const,
    themeName: 'Hanko Pop',
    dark: false,
    name: 'hanko-light',
  },
  {
    themeId: 'hanko-pop' as const,
    themeName: 'Hanko Pop',
    dark: true,
    name: 'hanko-dark',
  },
  {
    themeId: 'sumi-glass' as const,
    themeName: 'Sumi Glass',
    dark: true,
    name: 'glass-dark',
  },
  {
    themeId: 'neon-yatai' as const,
    themeName: 'Neon Yatai',
    dark: true,
    name: 'neon-dark',
  },
] as const;

for (const mode of THEME_MODES) {
  test(`Given ${mode.name} at 390px, Then the landing paints the theme's display face and keeps every state inside the viewport`, async ({
    page,
    quickOnboarding,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // The theme is stored in the local settings database, so choose it in Appearance
    // and sign out to reach the landing under that theme.
    await page.goto('/theme');
    await page.getByRole('button', { name: `Select ${mode.themeName} theme` }).click();
    if (mode.dark)
      await page
        .getByRole('radiogroup', { name: 'Color mode' })
        .getByRole('radio', { name: 'Dark', exact: true })
        .click();
    await expect(page.locator('html')).toHaveAttribute('data-display-font', THEMES[mode.themeId]);
    if (mode.dark) await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await waitForPingQuiet(page);
    await page.goto('/settings/app');
    await page.getByRole('button', { name: 'Sign out' }).click({ timeout: 20_000 });
    await expect(page).toHaveURL(/[?&]signIn=true/, { timeout: 30_000 });
    await expect(page.locator('html')).toHaveAttribute('data-display-font', THEMES[mode.themeId]);
    await driveLandingStates(page, testInfo, 390, mode.name, {
      themeId: mode.themeId,
      dark: mode.dark,
    });
  });
}

test("Given the landing's email step at 390px, Then a very long account address wraps in the upload preview without escaping the drawer", async ({
  page,
}, testInfo) => {
  await stubCapableHardware(page);
  await mockSupabaseSignIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: 20_000 });
  await page.getByLabel('Email').fill(LONG_EMAIL);
  await page.getByRole('button', { name: 'Email me a code', exact: true }).click();
  await page.getByLabel('One-time code').fill('123456');
  const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  const description = preview.getByText(/These rows will be added to/);
  await expect(description).toContainText(LONG_EMAIL);
  expect(
    await description.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
  ).toBe(true);
  const box = await expectDrawerSettled(page, preview);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await expect(preview.getByRole('button', { name: 'Upload library', exact: true })).toBeVisible();
  const lastButton = preview.getByRole('button', { name: 'Cancel', exact: true });
  const lastBox = await lastButton.boundingBox();
  expect(lastBox).not.toBeNull();
  expect(lastBox!.y + lastBox!.height).toBeLessThanOrEqual(844);
  await shot(page, testInfo, 'long-email-390-upload-dialog');
  await expectNoOverflow(page, 'long email upload dialog');
});

test('Given 320px and 360px phones, Then the six OTP slots stay in one row inside the card', async ({
  page,
}) => {
  await stubCapableHardware(page);
  await mockSupabaseSignIn(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  const email = page.getByLabel('Email');
  await expect(email).toBeVisible({ timeout: 20_000 });
  await email.fill(E2E_ACCOUNT_EMAIL);
  await page.getByRole('button', { name: 'Email me a code', exact: true }).click();
  await expect(page.getByLabel('One-time code')).toBeVisible({ timeout: 20_000 });
  for (const width of [320, 360] as const) {
    await page.setViewportSize({ width, height: 700 });
    await expectNoOverflow(page, `${width} code`);
    const panel = (await page.locator('[data-landing-panel]').boundingBox())!;
    const boxes = await page.locator('[data-slot="otp-input-slot"]').evaluateAll((slots) =>
      slots.map((slot) => {
        const rect = slot.getBoundingClientRect();
        return { top: rect.top, left: rect.left, right: rect.right, width: rect.width };
      }),
    );
    expect(boxes).toHaveLength(6);
    for (const box of boxes) {
      expect(Math.abs(box.top - boxes[0]!.top)).toBeLessThanOrEqual(1);
      expect(box.left).toBeGreaterThanOrEqual(panel.x);
      expect(box.right).toBeLessThanOrEqual(panel.x + panel.width);
      expect(box.width).toBeGreaterThanOrEqual(30);
    }
  }
});

test('Given the landing at 390px, Then keyboard focus order starts at the sign-in field and visible controls meet the touch target floor', async ({
  page,
}) => {
  await stubCapableHardware(page);
  await mockSupabaseSignIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Tab');
  const active = await page.evaluate(() => document.activeElement?.getAttribute('id'));
  expect(active).toBe('sync-email');
  // Every visible control in the card (buttons, links and the email field) meets the
  // 44px touch target floor.
  const controls = page.locator('[data-landing-panel] :is(button, a[href], input)');
  const heights = await controls.evaluateAll((elements) =>
    elements
      .map((element) => element.getBoundingClientRect())
      .filter((rect) => rect.width > 0 && rect.height > 0)
      .map((rect) => rect.height),
  );
  expect(heights.length).toBeGreaterThanOrEqual(2);
  for (const height of heights) expect(height).toBeGreaterThanOrEqual(44);
  const emailBox = await page.getByLabel('Email').boundingBox();
  expect(emailBox!.height).toBeGreaterThanOrEqual(44);
  // The primary stays full-colour at rest (never a washed-out disabled button) and an
  // empty submit is answered by the inline error.
  const primary = page.getByRole('button', { name: 'Email me a code', exact: true });
  await expect(primary).toBeEnabled();
  await expect(page.getByLabel('Email')).toHaveAttribute('placeholder', 'you@example.com');
  await primary.click();
  await expect(page.getByText('Enter a valid email address, like name@example.com.')).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Email')).toBeFocused();
});
