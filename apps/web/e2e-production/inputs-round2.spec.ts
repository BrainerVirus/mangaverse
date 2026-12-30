import { expect, type Locator, type Page } from '@playwright/test';
import {
  clickContinue,
  openOnboarding,
  signInOnLanding,
  test,
  waitForPingQuiet,
  settledBox,
} from './helpers.js';

test.describe.configure({ timeout: 90_000 });
test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, serviceWorkers: 'block' });

type Frame = {
  value: string | null;
  focused: boolean;
  caret: [number | null, number | null] | null;
};

type TokenFrame = { state: string | null; focused: boolean };

declare global {
  interface Window {
    stopInputFrames?: () => Frame[];
    stopTokenFrames?: () => TokenFrame[];
  }
}

async function sampleFrames(page: Page, field: Locator, action: () => Promise<void>) {
  const id = await field.getAttribute('id');
  if (!id) throw new Error('Frame sampling requires a stable input id');
  await page.evaluate((inputId) => {
    const frames: Frame[] = [];
    let request: number;
    const sample = () => {
      // Requery every frame: a detached node can still report its old value.
      const input = document.getElementById(inputId);
      frames.push({
        value: input instanceof HTMLInputElement ? input.value : null,
        focused: document.activeElement === input,
        caret:
          input instanceof HTMLInputElement ? [input.selectionStart, input.selectionEnd] : null,
      });
      request = requestAnimationFrame(sample);
    };
    request = requestAnimationFrame(sample);
    window.stopInputFrames = () => {
      cancelAnimationFrame(request);
      return frames;
    };
  }, id);

  await action();
  return page.evaluate(async () => {
    // Allow the DOM to paint the edit and any immediate React update.
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    return window.stopInputFrames?.() ?? [];
  });
}

async function edit(
  page: Page,
  field: Locator,
  before: string,
  after: string,
  action: () => Promise<void>,
  caret?: number,
) {
  const frames = await sampleFrames(page, field, action);
  expect(frames.length).toBeGreaterThanOrEqual(2);
  expect(
    frames.every((frame) => frame.focused),
    `focus while editing ${after}: ${JSON.stringify(frames)}`,
  ).toBe(true);
  const values = frames.map((frame) => frame.value);
  const firstEdit = values.indexOf(after);
  expect(
    firstEdit,
    `painted values while editing ${after}: ${JSON.stringify(values)}`,
  ).toBeGreaterThanOrEqual(0);
  expect(values.slice(0, firstEdit).every((value) => value === before)).toBe(true);
  expect(values.slice(firstEdit).every((value) => value === after)).toBe(true);
  if (caret !== undefined) {
    expect(
      frames
        .slice(firstEdit)
        .every((frame) => frame.caret?.[0] === caret && frame.caret[1] === caret),
      `caret while editing ${after}`,
    ).toBe(true);
  }
}

async function replaceByTyping(page: Page, field: Locator, text: string, trackCaret = true) {
  await field.tap();
  const old = await field.inputValue();
  await field.selectText();
  if (old !== '') {
    await edit(
      page,
      field,
      old,
      '',
      () => page.keyboard.press('Backspace'),
      trackCaret ? 0 : undefined,
    );
  }
  let prefix = '';
  for (const key of text) {
    const next = prefix + key;
    await edit(
      page,
      field,
      prefix,
      next,
      () => page.keyboard.type(key),
      trackCaret ? next.length : undefined,
    );
    prefix = next;
  }
}

async function expectBlur(page: Page, field: Locator, before: string, after: string) {
  const frames = await sampleFrames(page, field, () => field.blur());
  expect(frames.at(-1)).toMatchObject({ value: after, focused: false });
  expect(frames.every((frame) => frame.value === before || frame.value === after)).toBe(true);
}

/**
 * A chip field's painted state: its chips, then `#`, then the text still being
 * typed (the draft). `action|comedy#dra` is two chips and the draft `dra`.
 */
function tokenState(chips: readonly string[], draft = ''): string {
  return `${chips.join('|')}#${draft}`;
}

/** The state typing `text` into an empty chip field paints: each separator makes a chip. */
function typedState(text: string, separator: RegExp): string {
  const parts = text.split(separator);
  const draft = parts.pop() ?? '';
  return tokenState(
    parts.map((part) => part.trim()).filter((part) => part !== ''),
    draft,
  );
}

const TAG_SEPARATOR = /[,\n]+/;

async function sampleTokenFrames(page: Page, field: Locator, action: () => Promise<void>) {
  const id = await field.getAttribute('id');
  if (!id) throw new Error('Frame sampling requires a stable editor id');
  await page.evaluate((editorId) => {
    const frames: TokenFrame[] = [];
    let request: number;
    const sample = () => {
      // Requery every frame: a remounted editor must not report the old node.
      const editor = document.getElementById(editorId);
      let state: string | null = null;
      if (editor instanceof HTMLElement) {
        const chipSelector = '[data-slot="token-input-token"]';
        const chips = [...editor.querySelectorAll(chipSelector)].map((chip) => chip.textContent);
        const rest = editor.cloneNode(true);
        // Drop each chip's host, which also carries a visually hidden "token" label.
        for (const host of rest.querySelectorAll('[data-slot="token-input-host"]')) host.remove();
        const draft = (rest.textContent ?? '').replace(/[\u200B\uFEFF]/g, '');
        state = `${chips.join('|')}#${draft}`;
      }
      frames.push({ state, focused: editor !== null && document.activeElement === editor });
      request = requestAnimationFrame(sample);
    };
    request = requestAnimationFrame(sample);
    window.stopTokenFrames = () => {
      cancelAnimationFrame(request);
      return frames;
    };
  }, id);

  await action();
  return page.evaluate(async () => {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    return window.stopTokenFrames?.() ?? [];
  });
}

/** Like `edit`, for a chip field: focus holds and the paint moves once from before to after. */
async function editTokens(
  page: Page,
  field: Locator,
  before: string,
  after: string,
  action: () => Promise<void>,
) {
  const frames = await sampleTokenFrames(page, field, action);
  expect(frames.length).toBeGreaterThanOrEqual(2);
  expect(
    frames.every((frame) => frame.focused),
    `focus while editing ${after}: ${JSON.stringify(frames)}`,
  ).toBe(true);
  const states = frames.map((frame) => frame.state);
  const firstEdit = states.indexOf(after);
  expect(
    firstEdit,
    `painted states while editing ${after}: ${JSON.stringify(states)}`,
  ).toBeGreaterThanOrEqual(0);
  expect(states.slice(0, firstEdit).every((state) => state === before)).toBe(true);
  expect(
    states.slice(firstEdit).every((state) => state === after),
    `painted states after ${after}: ${JSON.stringify(states)}`,
  ).toBe(true);
}

async function currentTokenState(field: Locator): Promise<string> {
  return field.evaluate((editor) => {
    const chipSelector = '[data-slot="token-input-token"]';
    const chips = [...editor.querySelectorAll(chipSelector)].map((chip) => chip.textContent);
    const rest = editor.cloneNode(true);
    // Drop each chip's host, which also carries a visually hidden "token" label.
    for (const host of rest.querySelectorAll('[data-slot="token-input-host"]')) host.remove();
    const draft = (rest.textContent ?? '').replace(/[\u200B\uFEFF]/g, '');
    return `${chips.join('|')}#${draft}`;
  });
}

/**
 * Focuses a chip field on its empty right edge. Its centre can sit on a chip's
 * 44px touch remove target, and a tap there removes that chip.
 */
async function tapTokenField(field: Locator) {
  const box = await field.boundingBox();
  if (!box) throw new Error('chip field is not visible');
  await field.tap({ position: { x: box.width - 6, y: box.height / 2 } });
}

/** Empties a chip field (chips included) and types `text` one key at a time. */
async function replaceTokensByTyping(page: Page, field: Locator, text: string, separator: RegExp) {
  await tapTokenField(field);
  const old = await currentTokenState(field);
  if (old !== tokenState([])) {
    await clearTokens(page, field, old);
  }
  let prefix = '';
  for (const key of text) {
    const next = prefix + key;
    await editTokens(page, field, typedState(prefix, separator), typedState(next, separator), () =>
      page.keyboard.type(key),
    );
    prefix = next;
  }
}

async function clearTokens(page: Page, field: Locator, before: string) {
  await field.selectText();
  await editTokens(page, field, before, tokenState([]), () => page.keyboard.press('Backspace'));
}

async function expectTokenBlur(page: Page, field: Locator, before: string, after: string) {
  const frames = await sampleTokenFrames(page, field, () => field.blur());
  expect(frames.at(-1)).toMatchObject({ state: after, focused: false });
  expect(frames.every((frame) => frame.state === before || frame.state === after)).toBe(true);
}

/** A tap on the dimmed page above the sheet closes it, as a person would. */
async function closeLanguageSheet(page: Page): Promise<void> {
  const sheet = page.locator('[data-presentation="sheet"]');
  await expect(sheet).toBeVisible();
  await page.touchscreen.tap(40, 24);
  await expect(sheet).toHaveCount(0);
}

async function openSearch(page: Page) {
  await page.goto('/search?q=berserk');
  // At this phone width the filters live in the bottom sheet behind the Filters button
  // (W3.5); open it so the fields below are reachable exactly as they were inline.
  await page.getByRole('button', { name: /Filters/ }).tap();
  await expect(page.getByRole('region', { name: 'Search filters' })).toBeVisible({
    timeout: 30_000,
  });
}

test('Given Search Language filter, When typed, edited, blurred, refused and cleared, Then a tapped match commits the code and unknown text never does', async ({
  page,
  noServiceWorkerOnboarding,
  mockMangaDex,
}) => {
  await openSearch(page);
  // The language filter is a combobox (W3.5): its accessible name is the field label, and
  // while typing, the field only paints the query text. On a phone the list is a sheet: hiding
  // the keyboard keeps the text, and a tap on the match commits it (`en` → English).
  const field = page.getByRole('combobox', { name: 'Language', exact: true });
  const text = 'en';

  await replaceByTyping(page, field, text);
  await page.keyboard.press('ArrowLeft');
  const middle = text.slice(0, -1) + 'x' + text.slice(-1);
  await edit(page, field, text, middle, () => page.keyboard.type('x'), text.length);
  await edit(page, field, middle, text, () => page.keyboard.press('Backspace'), text.length - 1);
  await expectBlur(page, field, text, text);
  // Hiding the keyboard leaves the sheet open, with the match still in it.
  await page.waitForTimeout(1_000);
  await settledBox(page.locator('[data-presentation="sheet"]'));
  await page
    .getByRole('option', { name: /^English/ })
    .first()
    .tap();
  await expect(page.locator('[data-presentation="sheet"]')).toHaveCount(0);
  await expect(field).toHaveValue('English');
  await expect.poll(() => new URL(page.url()).searchParams.get('language')).toBe('en');

  // Unknown text is refused with a named field error; the committed code is untouched.
  // (Click first: the combobox only commits from its open list state.)
  await field.click();
  await field.fill('xx-YY');
  await page.keyboard.press('Enter');
  await expect(page.getByText(/isn't a language we know/)).toBeVisible();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(new URL(page.url()).searchParams.get('language')).toBe('en');
  const sheet = page.locator('[data-presentation="sheet"]');
  if (await sheet.isVisible()) await closeLanguageSheet(page);

  // Clearing goes through the summary chip, like every other filter.
  await page.getByRole('button', { name: /Show \d+ results?/ }).tap();
  await page.getByRole('button', { name: 'Remove language filter English' }).tap();
  await expect.poll(() => new URL(page.url()).searchParams.get('language')).toBeNull();
});

for (const { label, param, text, tags } of [
  {
    label: 'Included tags',
    param: 'tags',
    text: 'action, slice of life',
    tags: ['action', 'slice of life'],
  },
  {
    label: 'Excluded tags',
    param: 'excludedTags',
    text: 'drama, horror',
    tags: ['drama', 'horror'],
  },
]) {
  test(`Given Search ${label}, When typed, edited and cleared, Then every painted edit stays focused and commits on blur`, async ({
    page,
    noServiceWorkerOnboarding,
    mockMangaDex,
  }) => {
    await openSearch(page);
    const field = page.getByLabel(label, { exact: true });

    await replaceTokensByTyping(page, field, text, TAG_SEPARATOR);
    // The comma made a chip; the multi-word draft after it is edited in place.
    const typed = typedState(text, TAG_SEPARATOR);
    const draft = text.split(TAG_SEPARATOR).at(-1) ?? '';
    const middle = tokenState(tags.slice(0, -1), draft.slice(0, -1) + 'x' + draft.slice(-1));
    await page.keyboard.press('ArrowLeft');
    await editTokens(page, field, typed, middle, () => page.keyboard.type('x'));
    await editTokens(page, field, middle, typed, () => page.keyboard.press('Backspace'));
    // Typing alone never searched with the tags.
    expect(new URL(page.url()).searchParams.get(param)).toBeNull();

    await expectTokenBlur(page, field, typed, tokenState(tags));
    await expect.poll(() => new URL(page.url()).searchParams.get(param)).toBe(JSON.stringify(tags));

    await tapTokenField(field);
    await clearTokens(page, field, tokenState(tags));
    await expectTokenBlur(page, field, tokenState([]), tokenState([]));
    await expect.poll(() => new URL(page.url()).searchParams.get(param)).toBeNull();
  });
}

test('Given onboarding language preferences, When edited and cleared, Then the combobox draft stays stable and Continue is blocked until a language is chosen', async ({
  page,
}) => {
  // The account gate (owner decision 6d1280f9) turns a signed-out /onboarding
  // into the landing, so sign in first and walk the Focused Flow to Languages.
  await signInOnLanding(page);
  await openOnboarding(page);
  for (let step = 0; step < 3; step += 1) await clickContinue(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Languages' })).toBeVisible();

  await page.getByRole('radio', { name: /Only these languages/ }).click();
  const field = page.getByRole('combobox', { name: 'Add a language' });
  await expect(field).toBeVisible();
  await field.click();
  await field.fill('Jap');
  await page.getByRole('option', { name: /Japanese/ }).click();
  // The sheet stays for another choice; the languages chosen are behind it.
  await expect(field).toBeFocused();
  await closeLanguageSheet(page);
  await expect(page.getByRole('button', { name: 'Remove Japanese' })).toBeVisible();

  await page.getByRole('button', { name: 'Remove English' }).click();
  await page.getByRole('button', { name: 'Remove Japanese' }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Choose at least one language, or pick All languages.',
  );
  await page.getByRole('button', { name: 'Continue', exact: true }).tap();
  await expect(page.getByRole('heading', { level: 1, name: 'Languages' })).toBeVisible();
  await expect(field).toBeFocused();

  await page.getByRole('radio', { name: /All languages/ }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await clickContinue(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Shops' })).toBeVisible();
});

test('Given App settings, When languages and the space for covers are edited, Then both stay saved', async ({
  page,
  noServiceWorkerOnboarding,
}) => {
  await page.goto('/settings/app');
  await page.getByRole('button', { name: 'Add English' }).click();
  const languages = page.getByRole('combobox', { name: 'Add a language' });
  await languages.click();
  await page.keyboard.type('Japanese');
  await page.getByRole('option', { name: /Japanese/ }).click();
  await closeLanguageSheet(page);
  await expect(page.getByRole('button', { name: 'Remove Japanese' })).toBeVisible();

  const space = page.getByRole('slider', { name: 'Space for covers and pages' });
  await space.focus();
  await page.keyboard.press('ArrowRight');
  await waitForPingQuiet(page);
  await expect(space).toBeFocused();
  await expect(space).toHaveAttribute('aria-valuetext', '1 GB');
  await page.reload();
  await expect(space).toHaveAttribute('aria-valuetext', '1 GB');
  await expect(page.getByRole('button', { name: 'Remove English' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove Japanese' })).toBeVisible();
});

test('Given an open Save search dialog, When dismissed and reopened, Then the name draft is retained until saved', async ({
  page,
  noServiceWorkerOnboarding,
  mockMangaDex,
}) => {
  await openSearch(page);
  // Close the filter sheet so the sticky bar's Save search is reachable again.
  await page.getByRole('button', { name: /Show \d+ results?/ }).tap();
  const trigger = page.getByRole('button', { name: 'Save search', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Save this search' });
  const field = dialog.getByLabel('Saved search name');

  await trigger.tap();
  await expect(dialog).toBeVisible();
  const text = 'My search draft';
  await replaceByTyping(page, field, text);
  const closed = await sampleFrames(page, field, async () => {
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).tap();
    await expect(dialog).toBeHidden();
  });
  expect(closed.every((frame) => frame.value === text || frame.value === null)).toBe(true);

  // The first open supplied the input id. Use a stable locator while the
  // dialog subtree is unmounted, then check every frame after it remounts.
  await trigger.tap();
  await expect(field).toHaveValue(text);
  await dialog.getByRole('button', { name: 'Save', exact: true }).tap();
  await expect(page.getByRole('button', { name: text, exact: true })).toBeVisible();
});

test('Given a tag being composed, When IME Enter is sent before committing, Then composition keeps focus and commits exactly', async ({
  page,
  noServiceWorkerOnboarding,
  mockMangaDex,
}) => {
  await openSearch(page);
  const field = page.getByLabel('Included tags', { exact: true });
  await replaceTokensByTyping(page, field, 'action, ', TAG_SEPARATOR);
  // Let the first paint settle before the slow-composition sequence.
  await page.waitForTimeout(300);
  await expect(field).toBeFocused();

  // Playwright cannot drive the iOS keyboard. Emulate its composition session
  // while using browser-generated input events for the actual DOM edits.
  await field.dispatchEvent('compositionstart', { data: '' });
  await editTokens(page, field, tokenState(['action'], ' '), tokenState(['action'], ' に'), () =>
    page.keyboard.insertText('に'),
  );
  // The IME confirms a conversion with Enter. That key must not reach the
  // field's commit shortcut, or the composing text is committed half-done.
  await editTokens(page, field, tokenState(['action'], ' に'), tokenState(['action'], ' に'), () =>
    field.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
  );
  await expect(field).toBeFocused();
  expect(new URL(page.url()).searchParams.get('tags')).toBeNull();
  await editTokens(
    page,
    field,
    tokenState(['action'], ' に'),
    tokenState(['action'], ' に本'),
    () => page.keyboard.insertText('本'),
  );
  await field.dispatchEvent('compositionend', { data: 'に本' });
  await expect(field).toBeFocused();
  expect(await currentTokenState(field)).toBe(tokenState(['action'], ' に本'));

  await expectTokenBlur(
    page,
    field,
    tokenState(['action'], ' に本'),
    tokenState(['action', 'に本']),
  );
  await expect.poll(() => new URL(page.url()).searchParams.get('tags')).toBe('["action","に本"]');
});
