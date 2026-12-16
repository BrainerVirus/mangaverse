import { expect } from '@playwright/test';

import { openCommandPalette, test } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

const ADVANCED_ENTRIES = [
  { name: 'Advanced', url: /\/advanced$/ },
  { name: 'Theme editor', url: /\/advanced\/theme$/ },
  { name: 'Diagnostics', url: /\/advanced\/diagnostics$/ },
  { name: 'Migration', url: /\/advanced\/migration$/ },
] as const;

test('Given the sidebar, When Settings is chosen, Then the settings page opens', async ({
  page,
  quickOnboarding,
}) => {
  await page
    .locator('aside:not([data-tablet-rail])')
    .getByRole('link', { name: 'Settings', exact: true })
    .click();
  await expect(page).toHaveURL(/\/settings$/, { timeout: 20_000 });
});

/**
 * m8: the route settle never delays navigation. The destination is interactive from the first
 * frame (the enter starts at opacity .85, never hidden), so its heading is visible almost at
 * once — a settle awaited by the navigation would blow this budget even though it runs 140ms.
 */
test('Given a tab navigation, Then the destination is interactive before the enter settles', async ({
  page,
  quickOnboarding,
}) => {
  const startedAt = Date.now();
  await page
    .locator('aside:not([data-tablet-rail])')
    .getByRole('link', { name: 'Settings', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible({
    timeout: 5_000,
  });
  expect(Date.now() - startedAt).toBeLessThan(3_000);
  await expect(page).toHaveURL(/\/settings$/);
  // Interactivity is not gated on the tween: a control on the new page answers at once.
  await expect(page.getByRole('link', { name: 'Library', exact: true })).toBeEnabled();
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('Given reduced motion, When a tab navigation runs, Then the destination opens at once', async ({
    page,
    quickOnboarding,
  }) => {
    await page
      .locator('aside:not([data-tablet-rail])')
      .getByRole('link', { name: 'Settings', exact: true })
      .click();
    await expect(page).toHaveURL(/\/settings$/, { timeout: 5_000 });
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible({
      timeout: 5_000,
    });
    // No enter transform is left behind on the outlet.
    const transform = await page
      .locator('#main-content div.min-h-full')
      .first()
      .evaluate((element) => (element as HTMLElement).style.transform);
    expect(transform).toBe('');
  });
});

test('Given the sidebar, Then it lists Browse and Manage and none of the Settings hub tools', async ({
  page,
  quickOnboarding,
}) => {
  const sidebar = page.locator('aside:not([data-tablet-rail])');
  await expect(sidebar.getByRole('list', { name: 'Browse' })).toBeVisible();
  await expect(sidebar.getByRole('list', { name: 'Manage' })).toBeVisible();
  const hubTools = ['Backup', 'Onboarding', ...ADVANCED_ENTRIES.map((entry) => entry.name)];
  await Promise.all(
    hubTools.map((name) => expect(sidebar.getByRole('link', { name, exact: true })).toHaveCount(0)),
  );
});

test('Given the collapsed rail, When a rail link takes keyboard focus, Then its tooltip opens on the right edge and Escape closes it', async ({
  page,
  quickOnboarding,
}) => {
  const sidebar = page.locator('aside:not([data-tablet-rail])');
  await sidebar.getByRole('button', { name: 'Collapse sidebar' }).click();
  // Hovering the rail expands it after a beat; park the pointer on the page.
  await page.mouse.move(900, 400);
  // The rail animates its width; measure once it has settled.
  await expect
    .poll(() => sidebar.evaluate((el) => el.getBoundingClientRect().width))
    .toBeLessThanOrEqual(60);
  await expect(sidebar.getByRole('link', { name: 'Library', exact: true })).toBeVisible();
  await expect(page.getByRole('tooltip')).toHaveCount(0);

  await sidebar.getByRole('link', { name: 'Library', exact: true }).focus();
  await page.keyboard.press('Tab');
  const trigger = page.locator(':focus');
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveAttribute('data-side', 'right');
  // The trigger keeps its own name, and the tooltip is tied to it.
  const name = await trigger.getAttribute('aria-label');
  await expect(tooltip).toContainText(name ?? '');
  await expect(tooltip.locator('[data-slot="kbd"]')).toHaveCount(1);
  await expect(trigger).toHaveAccessibleName(name ?? '');
  const tooltipId = await tooltip.getAttribute('id');
  const refs = `${(await trigger.getAttribute('aria-labelledby')) ?? ''} ${(await trigger.getAttribute('aria-describedby')) ?? ''}`;
  expect(refs.split(/\s+/)).toContain(tooltipId);

  const triggerBox = await trigger.boundingBox();
  const tooltipBox = await tooltip.boundingBox();
  if (triggerBox === null || tooltipBox === null) throw new Error('no layout');
  // Beside the rail with a small gap, centred on the trigger.
  expect(tooltipBox.x).toBeGreaterThanOrEqual(triggerBox.x + triggerBox.width);
  expect(tooltipBox.x - (triggerBox.x + triggerBox.width)).toBeLessThanOrEqual(16);
  expect(
    Math.abs(tooltipBox.y + tooltipBox.height / 2 - (triggerBox.y + triggerBox.height / 2)),
  ).toBeLessThanOrEqual(2);

  await page.keyboard.press('Escape');
  await expect(tooltip).toBeHidden();
  await expect(trigger).toBeFocused();
});

test.describe('mobile More menu', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });

  for (const { name, url } of [
    { name: 'Extensions', url: /\/extensions(\?|$)/ },
    { name: 'Backup', url: /\/backup$/ },
    { name: 'Onboarding', url: /\/onboarding$/ },
    ...ADVANCED_ENTRIES,
  ]) {
    test(`Given the More menu, When ${name} is chosen, Then its route opens and the menu closes`, async ({
      page,
      quickOnboarding,
    }) => {
      await page.getByRole('button', { name: 'Open navigation menu' }).click();
      const menu = page.getByRole('dialog', { name: 'More' });
      await expect(menu).toBeVisible();

      await menu.getByRole('link', { name, exact: true }).click();
      await expect(page).toHaveURL(url, { timeout: 20_000 });
      await expect(menu).toBeHidden();
    });
  }
});

for (const { name, url } of [{ name: 'Settings', url: /\/settings$/ }, ...ADVANCED_ENTRIES]) {
  test(`Given the palette, When the ${name} shortcut runs, Then its route opens`, async ({
    page,
    quickOnboarding,
  }) => {
    const palette = await openCommandPalette(page);

    await page.getByLabel('Search commands').fill(name);
    await palette.getByRole('option', { name: new RegExp(`^${name}$`) }).click();

    await expect(page).toHaveURL(url, { timeout: 20_000 });
    await expect(palette).toBeHidden();
  });
}
