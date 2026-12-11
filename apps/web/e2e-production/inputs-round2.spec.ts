import { expect, type Locator, type Page } from '@playwright/test';
import {
  clickContinue,
  openOnboarding,
  signInOnLanding,
  test,
  waitForPingQuiet,
} from './helpers.js';

test.describe.configure({ timeout: 90_000 });
test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, serviceWorkers: 'block' });

type Frame = {
  value: string | null;
  focused: boolean;
  caret: [number | null, number | null] | null;
};

declare global {
  interface Window {
    stopInputFrames?: () => Frame[];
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

async function clearByTyping(page: Page, field: Locator, text: string) {
  await field.selectText();
  await edit(page, field, text, '', () => page.keyboard.press('Backspace'));
}

async function expectBlur(page: Page, field: Locator, before: string, after: string) {
  const frames = await sampleFrames(page, field, () => field.blur());
  expect(frames.at(-1)).toMatchObject({ value: after, focused: false });
  expect(frames.every((frame) => frame.value === before || frame.value === after)).toBe(true);
}

async function openSearch(page: Page) {
  await page.goto('/search?q=berserk');
  await expect(page.getByRole('region', { name: 'Search filters' })).toBeVisible({
    timeout: 30_000,
  });
}

for (const { label, text } of [
  { label: 'Language filter', text: 'en' },
  { label: 'Included tags', text: 'action, comedy' },
  { label: 'Excluded tags', text: 'drama, horror' },
]) {
  test(`Given Search ${label}, When typed, edited and cleared, Then every painted edit stays focused and commits`, async ({
    page,
    noServiceWorkerOnboarding,
    mockMangaDex,
  }) => {
    await openSearch(page);
    const field = page.getByLabel(label, { exact: true });

    await replaceByTyping(page, field, text);
    await page.keyboard.press('ArrowLeft');
    const middle = text.slice(0, -1) + 'x' + text.slice(-1);
    await edit(page, field, text, middle, () => page.keyboard.type('x'), text.length);
    await edit(page, field, middle, text, () => page.keyboard.press('Backspace'), text.length - 1);
    await expectBlur(page, field, text, text);
    await field.tap();
    await clearByTyping(page, field, text);
    await expectBlur(page, field, '', '');
  });
}

test('Given onboarding language preferences, When edited and cleared, Then the draft stays stable and blur keeps the last valid list', async ({
  page,
}) => {
  // The account gate (owner decision 6d1280f9) turns a signed-out /onboarding
  // into the landing, so sign in first; the field and commit semantics below are
  // unchanged and now run on the signed-in setup the gate serves.
  await signInOnLanding(page);
  await openOnboarding(page);
  for (let step = 0; step < 3; step += 1) await clickContinue(page);
  const field = page.getByLabel('Preferred content languages');
  await expect(field).toBeEnabled();

  const text = 'ja, en, es';
  await replaceByTyping(page, field, text);
  await expectBlur(page, field, text, text);
  await expect(field).toBeEnabled();
  await field.tap();
  await clearByTyping(page, field, text);
  // Empty language lists are invalid at commit, not while editing.
  await expectBlur(page, field, '', text);
  await clickContinue(page);
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await expect(field).toHaveValue(text);
});

test('Given App settings, When languages and cache size are edited, Then saving never resets a focused draft', async ({
  page,
  noServiceWorkerOnboarding,
}) => {
  await page.goto('/settings/app');
  const languages = page.getByLabel('Preferred languages', { exact: true });
  const text = 'ja, en, es';
  await replaceByTyping(page, languages, text);
  await expectBlur(page, languages, text, text);
  await languages.tap();
  await clearByTyping(page, languages, text);
  await expectBlur(page, languages, '', text);

  const cacheLimit = page.getByLabel('Local cache limit', { exact: true });
  await replaceByTyping(page, cacheLimit, '750', false);
  await waitForPingQuiet(page);
  await expect(cacheLimit).toBeFocused();
  await expectBlur(page, cacheLimit, '750', '750');
  await page.reload();
  await expect(languages).toHaveValue(text);
  await expect(cacheLimit).toHaveValue('750');
});

test('Given an open Save search dialog, When dismissed and reopened, Then the name draft is retained until saved', async ({
  page,
  noServiceWorkerOnboarding,
  mockMangaDex,
}) => {
  await openSearch(page);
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
  await replaceByTyping(page, field, 'action, ');
  // Let the first search pass settle before the slow-composition sequence.
  await page.waitForTimeout(300);
  await expect(field).toBeFocused();

  // Playwright cannot drive the iOS keyboard. Emulate its composition session
  // while using browser-generated input events for the actual DOM edits.
  await field.dispatchEvent('compositionstart', { data: '' });
  await edit(page, field, 'action, ', 'action, に', () => page.keyboard.insertText('に'));
  // The IME confirms a conversion with Enter. That key must not reach the
  // field's commit/blur shortcut, or the composing text is dropped.
  await edit(page, field, 'action, に', 'action, に', () =>
    field.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
  );
  await expect(field).toBeFocused();
  await edit(page, field, 'action, に', 'action, に本', () => page.keyboard.insertText('本'));
  await field.dispatchEvent('compositionend', { data: 'に本' });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('action, に本');

  await expectBlur(page, field, 'action, に本', 'action, に本');
  await expect.poll(() => new URL(page.url()).searchParams.get('tags')).toBe('["action","に本"]');
});
