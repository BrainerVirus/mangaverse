import { expect } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, openCommandPalette, test, waitForPingQuiet } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

const TITLE = 'Kuro no Shoukanshi';
const CHAPTER_BUTTON = /Ch\. 1 - The Summoner/;

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('Given a recently read title, When the palette opens, Then it appears under Recent and continues reading', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await expect(page).toHaveURL(/\/library/);

  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('In library')).toBeVisible();

  const chapter = page.getByRole('button', { name: CHAPTER_BUTTON });
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page).toHaveURL(/\/reader\/dev-md-ch-/, { timeout: 30_000 });
  // Controls start hidden (R8), and reduced motion hides the page badge with
  // them; the surface is the visible readiness signal.
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 30_000 });
  await waitForPingQuiet(page);

  await page.goto('/library');
  const palette = await openCommandPalette(page);
  await expect(palette.getByText(`Continue reading ${TITLE}`)).toBeVisible({ timeout: 20_000 });
  await expect(palette.getByText(`Open ${TITLE}`)).toBeVisible();

  await page.getByLabel('Search commands').fill('kuro');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/reader\/dev-md-ch-/, { timeout: 20_000 });
  await expect(palette).toBeHidden();
});

test('Given the palette is open, When a settings shortcut runs, Then the settings page opens', async ({
  page,
  quickOnboarding,
}) => {
  await expect(page).toHaveURL(/\/library/);

  await openCommandPalette(page);

  await page.getByLabel('Search commands').fill('reader settings');
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/\/settings\/reader/, { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Reader settings' })).toBeVisible();
});

for (const overlay of [
  { name: 'sheet', trigger: 'sheet-trigger', panel: 'sheet-panel' },
  { name: 'dialog', trigger: 'dialog-trigger', panel: 'dialog-panel' },
]) {
  test(`Given a ${overlay.name} is open, When Cmd+K opens the palette, Then the palette is on top, focused and usable, and Escape closes only it`, async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/design-system');
    await page.getByTestId(overlay.trigger).click();
    const below = page.getByTestId(overlay.panel);
    await expect(below).toBeVisible();
    await expect
      .poll(() => below.evaluate((element) => element.contains(document.activeElement)))
      .toBe(true);
    const focusedBelow = await page.evaluate(() => document.activeElement?.outerHTML);

    const palette = await openCommandPalette(page);
    const search = palette.getByRole('combobox', { name: 'Search commands' });
    await expect(search).toBeFocused();

    // Not inert, in the top layer, and the topmost thing under the pointer.
    const stacking = await search.evaluate((input) => {
      const dialog = input.closest('[role="dialog"]')!;
      const rect = input.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return {
        inert: input.closest('[inert]') !== null,
        topLayer: dialog.matches(':popover-open'),
        hit: hit !== null && dialog.contains(hit),
      };
    });
    expect(stacking).toEqual({ inert: false, topLayer: true, hit: true });
    // The overlay behind it is the inert one now.
    await expect
      .poll(() => below.evaluate((element) => element.closest('[inert]') !== null))
      .toBe(true);

    await page.keyboard.type('reader');
    await expect(palette.getByRole('option', { name: 'Reader settings' })).toBeVisible();
    await expect(palette.getByRole('option', { name: 'Go to Discover' })).toHaveCount(0);

    // One Escape, one layer: the palette closes, the overlay stays and gets its focus back.
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
    await expect(below).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.outerHTML))
      .toBe(focusedBelow);
    await expect
      .poll(() => below.evaluate((element) => element.closest('[inert]') === null))
      .toBe(true);

    // A press on the palette's scrim closes the palette, not the overlay.
    await openCommandPalette(page);
    await page.mouse.click(8, 8);
    await expect(palette).toBeHidden();
    await expect(below).toBeVisible();

    // Above the overlay, a command still runs from the keyboard.
    await openCommandPalette(page);
    await palette.getByRole('combobox', { name: 'Search commands' }).fill('reader settings');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/settings\/reader/, { timeout: 20_000 });
  });
}

test('Given the palette opened from the sidebar, When it is driven by keyboard and pointer, Then it selects, locks the page scroll and returns focus', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/settings/reader');
  await expect(page.getByRole('heading', { name: 'Reader settings' })).toBeVisible({
    timeout: 30_000,
  });
  const main = page.locator('#main-content');
  await expect
    .poll(() => main.evaluate((element) => element.scrollHeight > element.clientHeight))
    .toBe(true);

  const opener = page.getByRole('button', { name: 'Open command palette' });
  await opener.click();
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  const search = palette.getByRole('combobox', { name: 'Search commands' });
  await expect(search).toBeFocused();

  // Sections in order, the first row highlighted, arrows move the highlight.
  const groups = await palette.getByRole('group').allTextContents();
  expect(groups[0]).toContain('Navigation');
  const highlighted = palette.locator('[data-slot="command-item"][data-highlighted]');
  await expect(highlighted).toHaveText('Go to Discover');
  await page.keyboard.press('ArrowDown');
  await expect(highlighted).toHaveText('Go to Library');
  await expect(search).toBeFocused();

  // Tab stays inside the palette.
  await page.keyboard.press('Tab');
  await expect
    .poll(() => palette.evaluate((element) => element.contains(document.activeElement)))
    .toBe(true);

  // The page behind does not scroll under the wheel.
  const before = await main.evaluate((element) => element.scrollTop);
  await page.mouse.move(640, 560);
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(150);
  expect(await main.evaluate((element) => element.scrollTop)).toBe(before);

  // Escape with text typed closes at once, and focus returns to the opener.
  await search.focus();
  await page.keyboard.type('theme');
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await expect(opener).toBeFocused();

  // Scrolling works again once the palette is gone.
  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, 600);
  await expect.poll(() => main.evaluate((element) => element.scrollTop)).toBeGreaterThan(before);

  // A press on a row runs it; a press on the scrim only closes.
  await opener.click();
  await expect(palette).toBeVisible();
  await page.mouse.click(20, 580);
  await expect(palette).toBeHidden();
  await opener.click();
  await palette.getByRole('option', { name: 'Storage' }).click();
  await expect(page).toHaveURL(/\/storage/, { timeout: 20_000 });
  await expect(palette).toBeHidden();
});

interface PaletteAgent {
  snapshot: () => unknown;
  act: (input: {
    steps: { ref: string; action: string; args?: unknown[] }[];
  }) => Promise<{ ok: boolean }>;
}

test('Given the palette is open, When an agent searches and runs a command, Then it filters like typing and runs like a press', async ({
  page,
  quickOnboarding,
}) => {
  await page.addInitScript(() => {
    (globalThis as { mangaverseE2E?: boolean }).mangaverseE2E = true;
  });
  await page.goto('/library');
  const agentReady = () =>
    page.evaluate(
      () => (globalThis as { mangaverseAgent?: PaletteAgent }).mangaverseAgent !== undefined,
    );
  await expect.poll(agentReady).toBe(true);

  const opener = page.getByRole('button', { name: 'Open command palette' });
  await opener.click();
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();

  const entry = await page.evaluate(() => {
    const agent = (globalThis as { mangaverseAgent?: PaletteAgent }).mangaverseAgent!;
    const components = agent.snapshot() as {
      ref: string;
      component: string;
      label?: string;
      actions: string[];
    }[];
    return components.find((component) => component.component === 'command');
  });
  expect(entry).toBeDefined();
  expect(entry?.actions).toEqual(expect.arrayContaining(['run', 'setQuery', 'setValue']));
  const ref = entry!.ref;

  const setQuery = (text: string) =>
    page.evaluate(
      async ({ target, query }) => {
        const agent = (globalThis as { mangaverseAgent?: PaletteAgent }).mangaverseAgent!;
        return agent.act({ steps: [{ ref: target, action: 'setQuery', args: [query] }] });
      },
      { target: ref, query: text },
    );
  const search = palette.getByRole('combobox', { name: 'Search commands' });

  // A query filters exactly like typing it.
  expect((await setQuery('reader')).ok).toBe(true);
  await expect(search).toHaveValue('reader');
  await expect(palette.getByRole('option')).toHaveText(['Reader settings']);

  // A query that names a shown command exactly reads as that name, not its id.
  expect((await setQuery('')).ok).toBe(true);
  expect((await setQuery('backup')).ok).toBe(true);
  await expect(search).toHaveValue('Backup');
  await expect(palette.getByRole('option')).toHaveText(['Backup']);

  const highlighted = await page.evaluate(async (target) => {
    const agent = (globalThis as { mangaverseAgent?: PaletteAgent }).mangaverseAgent!;
    return agent.act({ steps: [{ ref: target, action: 'setValue', args: ['settings-backup'] }] });
  }, ref);
  expect(highlighted.ok).toBe(true);
  await expect(palette.locator('[data-slot="command-item"][data-highlighted]')).toHaveText(
    'Backup',
  );

  const ran = await page.evaluate(async (target) => {
    const agent = (globalThis as { mangaverseAgent?: PaletteAgent }).mangaverseAgent!;
    return agent.act({ steps: [{ ref: target, action: 'run', args: ['settings-backup'] }] });
  }, ref);
  expect(ran.ok).toBe(true);
  await expect(page).toHaveURL(/\/backup/, { timeout: 20_000 });
  await expect(palette).toBeHidden();
  await expect(opener).toBeFocused();
});
