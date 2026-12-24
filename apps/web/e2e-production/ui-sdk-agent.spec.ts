import { expect } from '@playwright/test';
import {
  currentPing,
  MANGADEX_APP_MANGA_ID,
  reloadDurable,
  showReaderControls,
  test,
  waitForPingQuiet,
} from './helpers.js';

interface AgentBridge {
  snapshot: () => unknown;
  act: (input: {
    steps: { ref: string; action: string; args?: unknown[] }[];
  }) => Promise<{ ok: boolean }>;
}

declare global {
  var mangaverseE2E: boolean | undefined;
  var mangaverseAgent: AgentBridge | undefined;
}

test('Given reader settings, When an agent toggles Show page number, Then it persists', async ({
  page,
  quickOnboarding,
}) => {
  await page.addInitScript(() => {
    globalThis.mangaverseE2E = true;
  });

  await page.goto('/settings/reader');
  const pageNumber = page.getByRole('switch', { name: 'Show page number' });
  await expect(pageNumber).toBeVisible({ timeout: 30_000 });
  await expect(pageNumber).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => page.evaluate(() => globalThis.mangaverseAgent !== undefined)).toBe(true);

  const snapshot = await page.evaluate(() => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.snapshot();
  });
  expect(JSON.stringify(snapshot)).toContain('Show page number');

  const result = await page.evaluate(async () => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.act({ steps: [{ ref: 'Show page number', action: 'setChecked', args: [false] }] });
  });
  expect(result.ok).toBe(true);
  await expect(pageNumber).toHaveAttribute('aria-checked', 'false');

  // Default deny: a control marked for a person cannot be changed by the bridge.
  await pageNumber.evaluate((element) => {
    element.setAttribute('data-agent-confirm', 'Changes the page-number visibility');
  });
  const denied = await page.evaluate(async () => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.act({ steps: [{ ref: 'Show page number', action: 'setChecked', args: [true] }] });
  });
  expect(denied.ok).toBe(false);
  await expect(pageNumber).toHaveAttribute('aria-checked', 'false');

  await page.reload();
  await expect(page.getByRole('switch', { name: 'Show page number' })).toHaveAttribute(
    'aria-checked',
    'false',
    { timeout: 30_000 },
  );
});

test('Given reader settings, When an agent sets Strip gap, Then it matches pointer and keyboard edits and persists', async ({
  page,
  quickOnboarding,
}) => {
  await page.addInitScript(() => {
    globalThis.mangaverseE2E = true;
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/settings/reader');
  const slider = page.getByRole('slider', { name: 'Strip gap', exact: true });
  await expect(slider).toHaveAttribute('aria-valuetext', '0px', { timeout: 30_000 });
  await expect(slider).toHaveAccessibleDescription('Space between pages in a continuous strip.');

  await expect
    .poll(() =>
      page.evaluate(() => {
        const entries = globalThis.mangaverseAgent?.snapshot() as
          | { component: string; label?: string; value: unknown; actions: string[] }[]
          | undefined;
        return entries?.find(
          ({ component, label }) => component === 'slider' && label === 'Strip gap',
        );
      }),
    )
    .toMatchObject({ value: 0, actions: ['setValue'] });
  const beforeAgent = await currentPing(page);
  const result = await page.evaluate(async () => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.act({ steps: [{ ref: 'Strip gap', action: 'setValue', args: [32] }] });
  });
  expect(result).toMatchObject({ ok: true });
  await expect(slider).toHaveAttribute('aria-valuetext', '32px');
  const field = page.locator('[data-slot="slider"]').filter({ has: slider });
  await expect(field.getByText('32px', { exact: true })).toBeVisible();
  await reloadDurable(page, beforeAgent);
  await expect(slider).toHaveValue('32');

  const beforeKeyboard = await currentPing(page);
  await slider.press('Home');
  await expect(slider).toHaveValue('0');
  await expect(field.locator('[data-slot="slider-thumb"]')).toHaveCSS('outline-width', '2px');
  await reloadDurable(page, beforeKeyboard);
  await expect(slider).toHaveAttribute('aria-valuetext', '0px');

  const track = field.locator('.slider-track');
  const box = await track.boundingBox();
  if (box === null) throw new Error('Strip gap track is not visible');
  const beforePointer = await currentPing(page);
  await track.click({ position: { x: box.width / 2, y: box.height / 2 } });
  await expect(slider).toHaveAttribute('aria-valuetext', '32px');
  await expect(field.getByText('32px', { exact: true })).toBeVisible();
  expect(await track.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(
    0,
  );
  await reloadDurable(page, beforePointer);
  await expect(slider).toHaveValue('32');
});

test('Given reader settings, When an agent picks a Reading mode in the select, Then it persists like a pointer or keyboard pick', async ({
  page,
  quickOnboarding,
}) => {
  await page.addInitScript(() => {
    globalThis.mangaverseE2E = true;
  });

  await page.goto('/settings/reader');
  const mode = page.getByRole('combobox', { name: 'Reading mode', exact: true });
  await expect(mode).toBeVisible({ timeout: 30_000 });
  // The trigger's text also holds its chevron glyph.
  await expect(mode).toContainText('Auto');
  await expect.poll(() => page.evaluate(() => globalThis.mangaverseAgent !== undefined)).toBe(true);

  const entry = await page.evaluate(() => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    const components = agent.snapshot() as {
      component: string;
      label?: string;
      value?: unknown;
      actions: string[];
    }[];
    return components.find(
      (component) => component.component === 'select' && component.label === 'Reading mode',
    );
  });
  expect(entry).toBeDefined();
  expect(entry?.value).toBe('auto');
  expect(entry?.actions).toEqual(expect.arrayContaining(['setOpen', 'setValue']));

  const result = await page.evaluate(async () => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.act({ steps: [{ ref: 'Reading mode', action: 'setValue', args: ['ltr'] }] });
  });
  expect(result.ok).toBe(true);
  await expect(mode).toContainText('Left to right');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await waitForPingQuiet(page);

  // The agent's choice is the one a person's pick writes: it survives a reload.
  await page.reload();
  const reloaded = page.getByRole('combobox', { name: 'Reading mode', exact: true });
  await expect(reloaded).toContainText('Left to right', { timeout: 30_000 });

  // setOpen opens the same popup a person sees.
  await expect.poll(() => page.evaluate(() => globalThis.mangaverseAgent !== undefined)).toBe(true);
  const opened = await page.evaluate(async () => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.act({ steps: [{ ref: 'Reading mode', action: 'setOpen', args: [true] }] });
  });
  expect(opened.ok).toBe(true);
  await expect(page.getByRole('option', { name: 'Left to right', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(reloaded).toBeFocused();

  // The pointer path changes the same control.
  await reloaded.click();
  await page.getByRole('option', { name: 'Right to left', exact: true }).click();
  await expect(reloaded).toContainText('Right to left');

  // And the keyboard path: open, move to Strip, choose it.
  await reloaded.focus();
  await page.keyboard.press('ArrowDown');
  const strip = page.getByRole('option', { name: 'Strip', exact: true });
  await expect(strip).toBeVisible();
  await page.keyboard.press('End');
  await expect(strip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(reloaded).toContainText('Strip');
  await expect(reloaded).toBeFocused();
  await waitForPingQuiet(page);

  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Reading mode', exact: true })).toContainText(
    'Strip',
    { timeout: 30_000 },
  );
});

test('Given production without the E2E flag, When the app loads, Then no agent bridge is exposed', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/settings/reader');
  await expect(page.getByRole('switch', { name: 'Show page number' })).toBeVisible({
    timeout: 30_000,
  });
  await expect.poll(() => page.evaluate(() => globalThis.mangaverseAgent === undefined)).toBe(true);
});

test('Given the reader quick panel, When an agent picks a reading mode, Then the group updates and persists like a click', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.addInitScript(() => {
    globalThis.mangaverseE2E = true;
  });

  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click({ force: true });
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
  await showReaderControls(page);

  const openQuick = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Reader settings' });
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    return dialog;
  };

  const quick = await openQuick();
  const leftToRight = quick.getByRole('radio', { name: 'Left to right', exact: true });
  await expect(leftToRight).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => page.evaluate(() => globalThis.mangaverseAgent !== undefined)).toBe(true);

  const snapshot = await page.evaluate(() => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.snapshot();
  });
  expect(JSON.stringify(snapshot)).toContain('Reading mode');

  const result = await page.evaluate(async () => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.act({ steps: [{ ref: 'Reading mode', action: 'setValue', args: ['ltr'] }] });
  });
  expect(result.ok).toBe(true);
  await expect(leftToRight).toHaveAttribute('aria-checked', 'true');
  await waitForPingQuiet(page);

  // The choice is the same one a click writes: it survives a reload.
  await page.reload();
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
  await showReaderControls(page);
  const reloaded = await openQuick();
  await expect(reloaded.getByRole('radio', { name: 'Left to right', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );

  // And the same control responds to the pointer path.
  const auto = reloaded
    .getByRole('radiogroup', { name: 'Reading mode' })
    .getByRole('radio', { name: 'Auto', exact: true });
  await auto.click();
  await expect(auto).toHaveAttribute('aria-checked', 'true');
});
test('Given app settings, When an agent sets the Local cache limit input, Then it saves like typing', async ({
  page,
  quickOnboarding,
}) => {
  await page.addInitScript(() => {
    globalThis.mangaverseE2E = true;
  });

  await page.goto('/settings/app');
  const limit = page.getByRole('spinbutton', { name: 'Local cache limit' });
  await expect(limit).toHaveValue('500', { timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => globalThis.mangaverseAgent !== undefined)).toBe(true);

  const entry = await page.evaluate(() => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    const components = agent.snapshot() as {
      component: string;
      label?: string;
      value?: unknown;
      actions: string[];
    }[];
    return components.find(
      (component) => component.component === 'input' && component.label === 'Local cache limit',
    );
  });
  expect(entry).toBeDefined();
  expect(entry?.value).toBe('500');
  expect(entry?.actions).toEqual(expect.arrayContaining(['setValue', 'clear']));

  // setValue goes through the same native onChange a keystroke does, so the
  // field saves it and it survives a reload.
  const set = await page.evaluate(async () => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.act({
      steps: [{ ref: 'Local cache limit', action: 'setValue', args: ['200'] }],
    });
  });
  expect(set.ok).toBe(true);
  await expect(limit).toHaveValue('200');
  await expect(page.getByText(/Limit: 200\.0 MB/)).toBeVisible();
  await reloadDurable(page);
  await expect(limit).toHaveValue('200', { timeout: 30_000 });

  // clear empties it like deleting the text: the draft stays and is flagged.
  await expect.poll(() => page.evaluate(() => globalThis.mangaverseAgent !== undefined)).toBe(true);
  const cleared = await page.evaluate(async () => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.act({ steps: [{ ref: 'Local cache limit', action: 'clear' }] });
  });
  expect(cleared.ok).toBe(true);
  await expect(limit).toHaveValue('');
  await expect(page.getByText('Enter a cache limit between 50 and 10,240 MiB.')).toBeVisible();

  // The pointer and keyboard path edits the same control and saves too.
  await limit.click();
  await page.keyboard.type('300');
  await expect(limit).toHaveValue('300');
  await page.keyboard.press('Tab');
  await reloadDurable(page);
  await expect(limit).toHaveValue('300', { timeout: 30_000 });
});

test('Given the Diagnostics event log, When an agent selects a filter tab, Then the tab and panel update like a click or a key press', async ({
  page,
  quickOnboarding,
}) => {
  await page.addInitScript(() => {
    globalThis.mangaverseE2E = true;
  });

  await page.goto('/diagnostics');
  const section = page.getByRole('region', { name: 'Event log' });
  const list = section.getByRole('tablist', { name: 'Filter events by kind' });
  await expect(list).toBeVisible({ timeout: 30_000 });
  const all = list.getByRole('tab', { name: 'All', exact: true });
  const errors = list.getByRole('tab', { name: 'Errors', exact: true });
  await expect(all).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => page.evaluate(() => globalThis.mangaverseAgent !== undefined)).toBe(true);

  const entry = await page.evaluate(() => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    const components = agent.snapshot() as {
      ref: string;
      component: string;
      label?: string;
      value?: unknown;
      actions: string[];
      items?: { value: string; label: string }[];
    }[];
    return components.find((component) => component.component === 'tabs');
  });
  expect(entry).toMatchObject({
    label: 'Filter events by kind',
    value: 'all',
    actions: ['setValue'],
  });
  expect(entry?.items?.map((item) => item.label)).toEqual([
    'All',
    'Errors',
    'Slow calls',
    'Reader timing',
  ]);

  // The indicator is one pill that sits on the selected tab's box.
  const pill = list.locator('[data-slot="tabs-indicator"]');
  const sitsOn = async (target: typeof all) => {
    await expect
      .poll(async () => {
        const [a, b] = await Promise.all([pill.boundingBox(), target.boundingBox()]);
        if (a === null || b === null) return Number.POSITIVE_INFINITY;
        return Math.max(Math.abs(a.x - b.x), Math.abs(a.width - b.width));
      })
      .toBeLessThan(1);
  };
  await expect(pill).toHaveAttribute('data-visible', '');
  await sitsOn(all);

  const result = await page.evaluate(async () => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.act({
      steps: [{ ref: 'Filter events by kind', action: 'setValue', args: ['error'] }],
    });
  });
  expect(result.ok).toBe(true);
  await expect(errors).toHaveAttribute('aria-selected', 'true');
  await expect(all).toHaveAttribute('aria-selected', 'false');
  await expect(section.getByRole('tabpanel')).toHaveCount(1);
  await expect(section.getByRole('tabpanel', { name: 'Errors' })).toBeVisible();
  await sitsOn(errors);
  // The pill slides on a change, 220 ms on translate only (M1 indicator; width snaps).
  await expect(pill).toHaveAttribute('data-activation-direction', 'right');
  expect(await pill.evaluate((el) => getComputedStyle(el).transitionDuration)).toBe('0.22s');
  expect(await pill.evaluate((el) => getComputedStyle(el).transitionProperty)).toBe('translate');

  // The pointer path changes the same control.
  const timing = list.getByRole('tab', { name: 'Reader timing', exact: true });
  await timing.click();
  await expect(timing).toHaveAttribute('aria-selected', 'true');
  await expect(section.getByRole('tabpanel', { name: 'Reader timing' })).toBeVisible();
  await sitsOn(timing);

  // And the keyboard path: arrows move focus and select, focus stays in the list.
  await page.keyboard.press('ArrowLeft');
  const slow = list.getByRole('tab', { name: 'Slow calls', exact: true });
  await expect(slow).toBeFocused();
  await expect(slow).toHaveAttribute('aria-selected', 'true');
  await expect(section.getByRole('tabpanel', { name: 'Slow calls' })).toBeVisible();
  await page.keyboard.press('Home');
  await expect(all).toBeFocused();
  await expect(all).toHaveAttribute('aria-selected', 'true');
  await sitsOn(all);

  // Reduced motion: the pill jumps instead of sliding.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('End');
  await expect(timing).toHaveAttribute('aria-selected', 'true');
  expect(await pill.evaluate((el) => getComputedStyle(el).transitionProperty)).toBe('none');
  await sitsOn(timing);
});

test('Given the reader settings sheet, When an agent closes it, Then it leaves like Escape and focus returns to Settings', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.addInitScript(() => {
    globalThis.mangaverseE2E = true;
  });

  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click({ force: true });
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
  await showReaderControls(page);

  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await settings.click();
  const sheet = page.getByRole('dialog', { name: 'Reader settings' });
  await expect(sheet).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => page.evaluate(() => globalThis.mangaverseAgent !== undefined)).toBe(true);

  // The snapshot lists the open sheet as a dialog the bridge can close.
  const entry = await page.evaluate(() => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    const components = agent.snapshot() as {
      component: string;
      label?: string;
      value?: unknown;
      actions: string[];
    }[];
    return components.find(
      (component) => component.component === 'dialog' && component.label === 'Reader settings',
    );
  });
  expect(entry).toBeDefined();
  expect(entry?.actions).toContain('setOpen');

  const result = await page.evaluate(async () => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.act({ steps: [{ ref: 'Reader settings', action: 'setOpen', args: [false] }] });
  });
  expect(result.ok).toBe(true);
  await expect(sheet).toBeHidden({ timeout: 2_000 });
  await expect(settings).toBeFocused();

  // The keyboard path closes the same sheet and lands focus in the same place.
  await settings.click();
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden({ timeout: 2_000 });
  await expect(settings).toBeFocused();
});

test('Given the save-search dialog, When an agent closes it, Then it closes like Cancel and focus returns to its button', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.addInitScript(() => {
    globalThis.mangaverseE2E = true;
  });

  await page.goto('/search');
  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  await searchbox.fill('berserk');
  const opener = page.getByRole('button', { name: 'Save search', exact: true });
  await expect(opener).toBeEnabled({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => globalThis.mangaverseAgent !== undefined)).toBe(true);
  const scrollerOverflow = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).overflow);
  const overflowBefore = await scrollerOverflow();

  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Save this search' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  // The page under a modal does not scroll, and the scrim paints under the panel:
  // both are `fixed z-50`, so the scrim must come first in the document.
  await expect.poll(scrollerOverflow).toBe('hidden');
  const scrimFirst = await dialog.evaluate((panel) => {
    const scrim = document.querySelector('[data-slot="dialog-backdrop"]');
    return (
      scrim !== null &&
      Boolean(scrim.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING)
    );
  });
  expect(scrimFirst).toBe(true);

  const entry = await page.evaluate(() => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    const components = agent.snapshot() as {
      component: string;
      label?: string;
      actions: string[];
    }[];
    return components.find((component) => component.component === 'dialog');
  });
  expect(entry?.label).toBe('Save this search');
  expect(entry?.actions).toEqual(expect.arrayContaining(['setOpen']));

  const result = await page.evaluate(async () => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.act({ steps: [{ ref: 'Save this search', action: 'setOpen', args: [false] }] });
  });
  expect(result.ok).toBe(true);
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect.poll(scrollerOverflow).toBe(overflowBefore);

  // The pointer and keyboard paths close the same dialog: the scrim, then Escape.
  await opener.click();
  await expect(dialog).toBeVisible();
  await page.mouse.click(8, 8);
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});
