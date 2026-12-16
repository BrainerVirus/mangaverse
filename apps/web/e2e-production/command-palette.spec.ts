import { expect, type Page } from '@playwright/test';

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

test('Given the palette is open, When commands match, Then the idle empty status paints no band and the results sit under the field; When nothing matches, Then the message shows', async ({
  page,
  quickOnboarding,
}) => {
  await expect(page).toHaveURL(/\/library/);
  const palette = await openCommandPalette(page);
  const field = palette.getByLabel('Search commands');
  const status = palette.getByRole('status');
  const list = palette.getByRole('listbox', { name: 'Commands' });
  await expect(list.getByRole('option').first()).toBeVisible();

  // The status region stays mounted for announcements; idle, it must take no room
  // (it used to paint its 64px of padding between the field and the first group).
  await expect.poll(async () => (await status.boundingBox())?.height).toBe(0);
  const fieldBox = await field.boundingBox();
  const listBox = await list.boundingBox();
  expect(fieldBox).not.toBeNull();
  expect(listBox).not.toBeNull();
  expect((listBox?.y ?? 0) - ((fieldBox?.y ?? 0) + (fieldBox?.height ?? 0))).toBeLessThanOrEqual(2);

  await field.fill('zzzz-no-such-command');
  await expect(status).toHaveText('No commands found.');
  expect((await status.boundingBox())?.height ?? 0).toBeGreaterThan(40);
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
  await expect(highlighted).toContainText('Go to Discover');
  await expect(highlighted.locator('[data-slot="kbd"]')).toHaveCount(2);
  await page.keyboard.press('ArrowDown');
  await expect(highlighted).toContainText('Go to Library');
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

interface ShellProbe {
  /** Mutations whose target sits inside the shell chrome, as `<selector>: <type> <detail>`. */
  mutations: string[];
  /** Whether each chrome node is still the very node the probe tagged (no remount). */
  same: Record<string, boolean>;
  rects: Record<string, string>;
  scrollTop: number;
  focused: string | null;
}

const SHELL_CHROME = {
  bottomNav: '[data-mobile-bottom-nav]',
  sidebar: 'aside:not([data-tablet-rail])',
  shell: '[data-app-shell]',
  main: '#main-content',
} as const;

/**
 * Records every DOM mutation inside the shell chrome (bottom nav, shell frame, the main
 * column's own attributes) and tags each chrome node, so a later read can tell a remount
 * (a new node) or a repaint-driving attribute/child change from a quiet shell.
 */
async function startShellProbe(page: Page) {
  await page.evaluate((selectors) => {
    const nodes = Object.fromEntries(
      Object.entries(selectors).map(([name, selector]) => [name, document.querySelector(selector)]),
    );
    const rect = (element: Element | null) => {
      if (element === null) return 'missing';
      const box = element.getBoundingClientRect();
      return [box.x, box.y, box.width, box.height].map((n) => Math.round(n)).join(',');
    };
    const mutations: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        const target =
          record.target instanceof Element ? record.target : record.target.parentElement;
        if (target === null) continue;
        for (const [name, selector] of Object.entries(selectors)) {
          // The main column's subtree is the page, not chrome: only its own attributes count.
          if (name === 'main' && record.target !== nodes.main) continue;
          if (name === 'shell' && record.target !== nodes.shell) continue;
          if (!target.closest(selector)) continue;
          const detail =
            record.type === 'attributes'
              ? `${record.attributeName}`
              : `+${record.addedNodes.length}/-${record.removedNodes.length}`;
          mutations.push(`${name}: ${record.type} ${detail} on ${target.tagName.toLowerCase()}`);
        }
      }
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    const initialRects = Object.fromEntries(
      Object.entries(nodes).map(([name, element]) => [name, rect(element)]),
    );
    (
      globalThis as { shellProbe?: () => ShellProbe & { initialRects: Record<string, string> } }
    ).shellProbe = () => ({
      mutations: [...mutations],
      same: Object.fromEntries(
        Object.entries(selectors).map(([name, selector]) => [
          name,
          nodes[name] !== null && document.querySelector(selector) === nodes[name],
        ]),
      ),
      rects: Object.fromEntries(
        Object.entries(selectors).map(([name, selector]) => [
          name,
          rect(document.querySelector(selector)),
        ]),
      ),
      initialRects,
      scrollTop: document.querySelector('#main-content')?.scrollTop ?? -1,
      focused: document.activeElement?.outerHTML.slice(0, 120) ?? null,
    });
  }, SHELL_CHROME);
}

function readShellProbe(page: Page) {
  return page.evaluate(() =>
    (
      globalThis as {
        shellProbe: () => ShellProbe & { initialRects: Record<string, string> };
      }
    ).shellProbe(),
  );
}

test.describe('on a phone', () => {
  test.use({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2.625,
    isMobile: true,
    hasTouch: true,
  });

  test('Given the mobile shell, When the page is tapped, scrolled and the palette shortcut is pressed in a form field, Then the shell chrome neither remounts, mutates, moves nor steals focus or scroll', async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/settings/reader');
    await expect(page.getByRole('heading', { name: 'Reader settings' })).toBeVisible({
      timeout: 30_000,
    });
    const main = page.locator('#main-content');
    await expect(page.locator(SHELL_CHROME.bottomNav)).toBeVisible();
    await expect
      .poll(() => main.evaluate((element) => element.scrollHeight > element.clientHeight))
      .toBe(true);
    // Let the route's own entrance settle before recording.
    await waitForPingQuiet(page);
    await page.waitForTimeout(500);
    await startShellProbe(page);

    // Ordinary taps and scrolls that have nothing to do with the chrome.
    await page.getByRole('heading', { name: 'Reader settings' }).tap();
    await main.evaluate((element) => element.scrollBy(0, 300));
    await main.evaluate((element) => element.scrollBy(0, -120));
    await page.waitForTimeout(300);

    // A hardware keyboard on a phone or tablet: the palette shortcut inside a form field.
    const field = page
      .locator('#main-content input, #main-content [role="slider"], #main-content button')
      .first();
    await field.focus();
    const scrollBefore = await main.evaluate((element) => element.scrollTop);
    const focusBefore = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120));
    await page.keyboard.press('ControlOrMeta+k');
    await page.waitForTimeout(300);
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+k');
    await page.waitForTimeout(300);

    const probe = await readShellProbe(page);
    expect(probe.mutations).toEqual([]);
    expect(probe.same).toEqual({ bottomNav: true, sidebar: true, shell: true, main: true });
    expect(probe.rects).toEqual(probe.initialRects);
    expect(probe.focused).toBe(focusBefore);
    expect(probe.scrollTop).toBe(scrollBefore);

    // The probe does see the chrome's own state: a tab press moves `aria-current` in the bar.
    await page.locator(SHELL_CHROME.bottomNav).getByRole('link', { name: 'Library' }).tap();
    await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
    await expect
      .poll(async () => (await readShellProbe(page)).mutations.join('\n'))
      .toContain('bottomNav: attributes aria-current');

    // The shortcut pressed on a phone left nothing armed: widening to a desktop window
    // must not pop a palette nobody opened.
    await page.keyboard.press('ControlOrMeta+k');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(500);
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0);
  });
});

test.describe('on a touch tablet in landscape', () => {
  test.use({
    viewport: { width: 1180, height: 820 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });

  test('Given the palette is opened and closed over a scrolled page, Then the sidebar and frame keep their nodes, boxes and scroll, and focus returns', async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/settings/reader');
    await expect(page.getByRole('heading', { name: 'Reader settings' })).toBeVisible({
      timeout: 30_000,
    });
    const main = page.locator('#main-content');
    await expect
      .poll(() => main.evaluate((element) => element.scrollHeight > element.clientHeight))
      .toBe(true);
    await main.evaluate((element) => element.scrollBy(0, 240));
    await waitForPingQuiet(page);
    await page.waitForTimeout(500);
    const field = page.locator('#main-content button').first();
    await field.focus();
    const focusBefore = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120));
    const scrollBefore = await main.evaluate((element) => element.scrollTop);
    await startShellProbe(page);

    const openAndClose = async () => {
      const palette = await openCommandPalette(page);
      await expect(palette.getByRole('combobox', { name: 'Search commands' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(palette).toBeHidden();
    };
    await openAndClose();
    await openAndClose();

    const probe = await readShellProbe(page);
    // The modal makes the page behind it inert while it is open; nothing else in the chrome
    // may change, and every inert it set is lifted again.
    expect(
      probe.mutations.filter((line) => !/ attributes (inert|aria-hidden) /.test(line)),
    ).toEqual([]);
    expect(probe.same).toEqual({ bottomNav: true, sidebar: true, shell: true, main: true });
    expect(probe.rects).toEqual(probe.initialRects);
    expect(await page.locator('[inert]').count()).toBe(0);
    expect(probe.scrollTop).toBe(scrollBefore);
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120)))
      .toBe(focusBefore);
  });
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

test('Given a library title, When the palette searches for it, Then the local title result opens its detail page', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('In library')).toBeVisible();
  await waitForPingQuiet(page);

  await page.goto('/library');
  const palette = await openCommandPalette(page);
  await page.getByLabel('Search commands').fill('kuro');
  const titlesGroup = palette.getByRole('group').filter({ hasText: 'Library titles' });
  const titleResult = titlesGroup.getByRole('option', { name: `Open ${TITLE}` });
  await expect(titleResult).toBeVisible({ timeout: 20_000 });
  await titleResult.click();
  await expect(page).toHaveURL(new RegExp(`/manga/${MANGADEX_APP_MANGA_ID}`), { timeout: 20_000 });
  await expect(palette).toBeHidden();
});

test('Given the shell, When ? is pressed, Then the keyboard shortcuts dialog opens and Escape returns focus', async ({
  page,
  quickOnboarding,
}) => {
  const opener = page.getByRole('button', { name: 'Open command palette' });
  await opener.focus();
  await page.keyboard.press('?');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText('Open command palette')).toBeVisible();
  await expect(dialog.getByText('Go to Library')).toBeVisible();
  await expect(dialog.locator('[data-slot="kbd"]').first()).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test('Given the palette, When the shortcuts help command runs, Then the shortcuts dialog opens after it closes', async ({
  page,
  quickOnboarding,
}) => {
  const palette = await openCommandPalette(page);
  await palette.getByLabel('Search commands').fill('keyboard shortcuts');
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible({
    timeout: 20_000,
  });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeHidden();
});

test('Given the shell, When G then L is pressed, Then Library opens; / opens Search with its field focused', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/settings/reader');
  await expect(page.getByRole('heading', { name: 'Reader settings' })).toBeVisible({
    timeout: 30_000,
  });
  await page.keyboard.press('g');
  await page.keyboard.press('l');
  await expect(page).toHaveURL(/\/library$/, { timeout: 20_000 });

  await page.keyboard.press('/');
  await expect(page).toHaveURL(/\/search/, { timeout: 20_000 });
  await expect(page.getByTestId('search-input')).toBeFocused({ timeout: 20_000 });
});

test('Given a palette command was just run, When the palette reopens, Then the target is listed first under Recent', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/settings/reader');
  await expect(page.getByRole('heading', { name: 'Reader settings' })).toBeVisible({
    timeout: 30_000,
  });
  const first = await openCommandPalette(page);
  await first.getByLabel('Search commands').fill('library');
  await first.getByRole('option', { name: 'Go to Library' }).click();
  await expect(page).toHaveURL(/\/library$/, { timeout: 20_000 });
  await expect(first).toBeHidden();

  const second = await openCommandPalette(page);
  const groups = second.getByRole('group');
  await expect(groups.first()).toContainText('Recent');
  const recentOption = groups.first().getByRole('option', { name: 'Go to Library' });
  await expect(recentOption).toBeVisible();

  // Every shown option has its own value/DOM id, even when the Recent copy
  // duplicates the Navigation command still listed below it.
  const optionIds = await second
    .getByRole('option')
    .evaluateAll((options) => options.map((option) => option.id));
  expect(new Set(optionIds).size).toBe(optionIds.length);

  // Opening highlights the Recent copy; arrows move off and back; Enter runs it.
  const search = second.getByRole('combobox', { name: 'Search commands' });
  const recentId = await recentOption.getAttribute('id');
  await expect(search).toHaveAttribute('aria-activedescendant', recentId ?? '');
  const highlighted = second.locator('[data-slot="command-item"][data-highlighted]');
  await expect(highlighted).toContainText('Go to Library');
  await page.keyboard.press('ArrowDown');
  await expect(highlighted).toContainText('Go to Discover');
  await page.keyboard.press('ArrowUp');
  await expect(highlighted).toContainText('Go to Library');
  await page.keyboard.press('Enter');
  await expect(second).toBeHidden();
  await expect(page).toHaveURL(/\/library$/, { timeout: 20_000 });
});
