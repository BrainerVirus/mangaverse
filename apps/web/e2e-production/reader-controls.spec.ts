import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import {
  MANGADEX_APP_MANGA_ID,
  settledBox,
  showReaderControls,
  stubCapableHardware,
  test,
} from './helpers.js';

test.describe.configure({ timeout: 90_000 });

async function openReader(page: Page) {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  const chapter = page.getByRole('button', { name: /Chapter 1 · The Summoner/ });
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
}

/**
 * The rendered image count a layout must hold before it counts as settled.
 * A count that merely passes through the expected value mid-transition (for
 * example 1 image for a moment before a paired single page renders 2 again)
 * is not the committed layout, so require the count to hold.
 */
const SETTLE_HOLD_MS = 750;

async function expectSettledImageCount(locator: Locator, expected: number) {
  let stableSince: number | null = null;
  await expect
    .poll(
      async () => {
        const count = await locator.count();
        if (count !== expected) {
          stableSince = null;
          return `count=${count}`;
        }
        stableSince ??= Date.now();
        return Date.now() - stableSince >= SETTLE_HOLD_MS ? 'settled' : 'settling';
      },
      { timeout: 20_000, intervals: [50, 100, 100, 100] },
    )
    .toBe('settled');
}

test('Given a chapter opens, When the reader first paints, Then the controls are hidden until a tap', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await openReader(page);
  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  await expect(toolbar).toHaveCount(0);
  await expect(page.locator('[role="toolbar"]')).toHaveAttribute('aria-hidden', 'true');

  const surface = page.getByTestId('reader-surface');
  const box = (await surface.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(toolbar).toBeVisible();
  await expect(page.locator('[role="toolbar"]')).toHaveAttribute('aria-hidden', 'false');
});

test('Given an open chapter, When tapping the page edges, Then the page advances and returns', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await openReader(page);
  const surface = page.getByTestId('reader-surface');
  const box = (await surface.boundingBox())!;

  await page.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.5);
  await expect(page.getByText('2 / 37')).toBeVisible();

  await page.mouse.click(box.x + box.width * 0.15, box.y + box.height * 0.5);
  await expect(page.getByText('1 / 37')).toBeVisible();
});

test('Given an open chapter, When changing settings, Then the layout changes and the page does not', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await openReader(page);
  await showReaderControls(page);
  // Page 1 is the cover (treatFirstPageAsCover), so it renders alone in double
  // layout too; advance to page 2 where a real spread exists.
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText('2 / 37')).toBeVisible();

  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reader settings' });
  await expect(dialog).toBeVisible();
  // O4: the quick-settings sheet paints the stage tier, not app glass.
  await expect(dialog.locator('[data-glass-tier="stage"]')).toBeVisible();
  // Focus moves into the sheet on open: the scope comes first, on This title.
  await expect(dialog.getByRole('radio', { name: 'This title' })).toBeFocused();

  const images = page.getByTestId('reader-surface').locator('img');
  const doubleButton = dialog.getByRole('radio', { name: 'Double', exact: true });
  const singleButton = dialog.getByRole('radio', { name: 'Single', exact: true });

  // aria-checked flips only after the optimistic settings write lands and the
  // reader re-renders; the stable-count assertion polls until the committed
  // layout holds, so a transient frame can never satisfy it.
  await doubleButton.click();
  await expect(doubleButton).toHaveAttribute('aria-checked', 'true');
  await expectSettledImageCount(images, 2);
  await expect(page.getByText('2 / 37')).toBeVisible();

  await singleButton.click();
  await expect(singleButton).toHaveAttribute('aria-checked', 'true');
  await expectSettledImageCount(images, 1);
  // Using the settings controls must never leak into the tap zones and page.
  await expect(page.getByText('2 / 37')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  // Focus returns to the trigger.
  await expect(page.getByRole('button', { name: 'Settings' })).toBeFocused();
});

test('Given the settings sheet open, When any mode control is clicked, Then the reading page does not change', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await openReader(page);
  await showReaderControls(page);
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText('2 / 37')).toBeVisible();

  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reader settings' });
  await expect(dialog).toBeVisible();

  const staysOnPageTwo = async (control: Locator) => {
    await control.click();
    await expect(control).toHaveAttribute('aria-checked', 'true');
    // Let the settings write and reader re-render settle before reading the page.
    await expect(page.getByText('2 / 37')).toBeVisible();
  };

  const layout = dialog.getByRole('radiogroup', { name: 'Page layout' });
  for (const name of ['Double', 'Single', 'Auto']) {
    await staysOnPageTwo(layout.getByRole('radio', { name, exact: true }));
  }
  const reading = dialog.getByRole('radiogroup', { name: 'Reading mode' });
  for (const name of ['Right to left', 'Left to right', 'Auto', 'Strip']) {
    await staysOnPageTwo(reading.getByRole('radio', { name, exact: true }));
  }
});

test('Given the settings sheet, When Tab navigates, Then focus stays inside until close and returns to Settings', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await openReader(page);
  await showReaderControls(page);
  const settingsButton = page.getByRole('button', { name: 'Settings' });
  await settingsButton.click();
  const dialog = page.getByRole('dialog', { name: 'Reader settings' });
  await expect(dialog).toBeVisible();
  // The first control on open is the scope choice, on This title.
  await expect(dialog.getByRole('radio', { name: 'This title' })).toBeFocused();

  const activeInsideDialog = () =>
    page.evaluate(() => {
      const dialogElement = document.querySelector('[role="dialog"][aria-label="Reader settings"]');
      const active = document.activeElement;
      return (
        dialogElement !== null && active instanceof HTMLElement && dialogElement.contains(active)
      );
    });
  const focusables = dialog.locator(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
  );
  const focusableCount = await focusables.count();
  expect(focusableCount).toBeGreaterThan(0);

  // Tab through more than one full cycle: focus never leaves the dialog.
  for (let step = 0; step < focusableCount + 2; step += 1) {
    await page.keyboard.press('Tab');
    expect(await activeInsideDialog()).toBe(true);
  }

  // Both wrap edges hold: Tab from the last control and Shift+Tab from the first.
  await focusables.last().focus();
  await page.keyboard.press('Tab');
  expect(await activeInsideDialog()).toBe(true);
  await focusables.first().focus();
  await page.keyboard.press('Shift+Tab');
  expect(await activeInsideDialog()).toBe(true);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(settingsButton).toBeFocused();
});

test('Given the vertical scroll mode, When the wheel scrolls, Then the strip scrolls and the page advances', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await openReader(page);
  await showReaderControls(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reader settings' });
  await expect(dialog).toBeVisible();
  const stripChoice = dialog.getByRole('radio', { name: 'Strip', exact: true });
  await stripChoice.click();
  await expect(stripChoice).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  const strip = page.getByTestId('reader-scroll-view');
  await expect(strip).toBeVisible({ timeout: 20_000 });
  // The continuous strip is genuinely scrollable, not a fixed-height viewport.
  await expect
    .poll(() => strip.evaluate((element) => element.scrollHeight - element.clientHeight), {
      timeout: 10_000,
    })
    .toBeGreaterThan(0);

  const surfaceBox = (await page.getByTestId('reader-surface').boundingBox())!;
  await page.mouse.move(surfaceBox.x + surfaceBox.width / 2, surfaceBox.y + surfaceBox.height / 2);
  await page.mouse.wheel(0, 2000);

  await expect
    .poll(() => strip.evaluate((element) => element.scrollTop), { timeout: 10_000 })
    .toBeGreaterThan(0);
  const indicator = page.getByText(/^\d+ \/ 37$/).first();
  await expect
    .poll(
      async () => {
        const text = (await indicator.textContent()) ?? '';
        return Number(text.match(/^(\d+) \/ 37$/)?.[1] ?? 0);
      },
      { timeout: 10_000 },
    )
    .toBeGreaterThan(1);
});

test('Given an open chapter, When hovering and dragging the rail, Then a page preview follows and the page changes', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await openReader(page);
  await showReaderControls(page);
  // Split Plates floats one stage plate behind each chrome bar.
  await expect(page.locator('[data-glass-tier="stage"]')).toHaveCount(2);
  const rail = page.getByRole('slider', { name: 'Page slider' });
  const box = await settledBox(rail);

  // Hover: a preview popover with a rendered page image follows the pointer.
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
  const preview = page.getByTestId('reader-rail-preview');
  await expect(preview).toBeVisible();
  // The two chrome plates plus the preview's own stage surface.
  await expect(page.locator('[data-glass-tier="stage"]')).toHaveCount(3);
  await expect(preview.locator('img')).toBeVisible({ timeout: 20_000 });
  await expect(preview).toContainText('19');

  // Drag the thumb to the end: the page follows the pointer while dragging.
  // Slow down and settle between events: CI load can coalesce a fast drag into
  // no change at all, which made this the only flaky test in the suite.
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(50);
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2, { steps: 10 });
  await page.waitForTimeout(50);
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height / 2, { steps: 20 });
  await page.waitForTimeout(50);
  await page.mouse.up();
  await expect(page.getByText(/3[0-9] \/ 37/)).toBeVisible({ timeout: 20_000 });

  // The rail fill is proportional to the page the drag landed on.
  const indicator =
    (await page
      .getByText(/\d+ \/ 37/)
      .first()
      .textContent()) ?? '';
  const pageNumber = Number(indicator.match(/(\d+) \/ 37/)?.[1] ?? '0');
  const fraction = (pageNumber - 1) / 36;

  // The fill and thumb transition to the new fraction, so poll the rendered value
  // rather than reading one mid-tween frame.
  const fillScale = () =>
    page
      .getByTestId('reader-rail-fill')
      .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
  await expect
    .poll(async () => Math.abs((await fillScale()) - fraction) < 0.02, { timeout: 5_000 })
    .toBe(true);

  // The thumb rides the same fraction through `left` (its translate only centers
  // it), so a thumb that stops tracking the page position fails here.
  const thumbFraction = () =>
    page.getByTestId('reader-rail-thumb').evaluate((el) => {
      const parent = el.parentElement;
      if (!parent) return -1;
      return parseFloat(getComputedStyle(el).left) / parseFloat(getComputedStyle(parent).width);
    });
  await expect
    .poll(async () => Math.abs((await thumbFraction()) - fraction) < 0.02, { timeout: 5_000 })
    .toBe(true);
});

test('Given the view toggle, When it is driven by the keyboard, Then the pressed view moves without a morphing highlight', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await openReader(page);
  await showReaderControls(page);

  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  const view = toolbar.getByRole('group', { name: 'View' });
  const single = view.getByRole('button', { name: 'Single', exact: true });
  const double = view.getByRole('button', { name: 'Double', exact: true });
  const strip = view.getByRole('button', { name: 'Strip', exact: true });

  // A real toggle group for assistive tech: every option exposes its pressed state, and exactly
  // one is pressed. Auto layout in this landscape viewport resolves to Double.
  await expect(single).toHaveAttribute('aria-pressed', 'false');
  await expect(double).toHaveAttribute('aria-pressed', 'true');
  await expect(strip).toHaveAttribute('aria-pressed', 'false');
  // Flat stage buttons: no trough, no morphing highlight (Split Plates).
  await expect(page.getByTestId('reader-mode-highlight')).toHaveCount(0);
  await expect(view.locator('[data-glass-tier]')).toHaveCount(0);
  // The pressed view is a brighter plate fill than its neighbours.
  const fill = (locator: typeof single) =>
    locator.evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(await fill(double)).not.toBe(await fill(single));

  // One tab stop: focus lands on the pressed item; arrows move, Enter presses.
  await double.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(single).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(single).toHaveAttribute('aria-pressed', 'true');
  await expect(double).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('reader-surface').locator('img')).toHaveCount(1, {
    timeout: 20_000,
  });

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(strip).toBeFocused();
  await page.keyboard.press('Space');
  await expect(strip).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('reader-scroll-view')).toBeVisible({ timeout: 20_000 });
});

test('Given an open chapter, When clicking Maximize, Then the document goes fullscreen', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await openReader(page);
  await showReaderControls(page);

  await page.getByRole('button', { name: 'Maximize' }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);

  await page.evaluate(() => document.exitFullscreen());
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
});

test('Given the reader chrome, When each control is clicked, Then the page does not advance', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await openReader(page);
  await showReaderControls(page);
  // Sit on a page that can move in either direction, so a click that leaks into
  // the tap zones is visible either way.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const indicator = page.getByText('3 / 37');
  await expect(indicator).toBeVisible();

  // The tap handler lives on the reader surface alone: a chrome control nested
  // inside it would receive that handler's clicks.
  expect(
    await page.evaluate(() => {
      const surface = document.querySelector('[data-testid="reader-surface"]');
      const chrome = document.querySelector('[role="toolbar"]');
      return surface !== null && chrome !== null && surface.contains(chrome);
    }),
  ).toBe(false);

  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  const chromeStillOpen = async () => {
    // A leaked tap would also toggle the chrome away (pointer-events: none).
    await expect(page.getByTestId('reader-chrome-plate-top')).toHaveCSS('pointer-events', 'auto');
    await expect(indicator).toHaveText('3 / 37');
  };

  await toolbar.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('dialog', { name: 'Reader settings' })).toBeVisible();
  // The open dialog hides the chrome from the accessibility tree, so the
  // isolation is asserted once the sheet is closed again.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Reader settings' })).toBeHidden();
  await chromeStillOpen();

  await toolbar.getByRole('button', { name: 'Maximize' }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  await chromeStillOpen();
  await page.evaluate(() => document.exitFullscreen());
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);

  await toolbar.getByRole('button', { name: 'Double' }).click();
  await chromeStillOpen();
  await toolbar.getByRole('button', { name: 'Single' }).click();
  await chromeStillOpen();

  // The chrome's own text is not a control and must not be a tap either. The title, chapter,
  // page and source are not among it: they live inside the title control, which closes.
  for (const counter of await toolbar
    .locator('[data-reader-chrome-row="rail"] span.type-meta.tabular-nums')
    .all()) {
    await counter.click();
    await chromeStillOpen();
  }

  // The persistent back pill, metadata and all, is the one control whose job is to leave the reader.
  await page.getByRole('button', { description: 'Closes the reader' }).click();
  await expect(page).not.toHaveURL(/\/reader\//);
  await expect(toolbar).toHaveCount(0);
});

test('Given reader glass, When transparency is reduced, Then glass layers resolve opaque', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await stubCapableHardware(page);
  await openReader(page);
  await showReaderControls(page);
  const stage = page
    .locator('[data-testid="reader-chrome-plate-bottom"]')
    .locator('[data-glass-tier="stage"]');

  await expect(stage).toBeVisible();
  await expect
    .poll(() => stage.evaluate((element) => getComputedStyle(element).backdropFilter))
    .not.toBe('none');

  await page.evaluate(() => document.documentElement.setAttribute('data-transparency', 'solid'));
  await expect
    .poll(() => stage.evaluate((element) => getComputedStyle(element).backdropFilter))
    .toBe('none');
  await expect
    .poll(() => stage.evaluate((element) => getComputedStyle(element).backgroundColor))
    .toBe('rgba(0, 0, 0, 0.88)');
});

test('Given a hovered page rail, When the pointer moves along it, Then the preview is centred on the pointer', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await openReader(page);
  await showReaderControls(page);
  const box = await settledBox(page.getByRole('slider', { name: 'Page slider' }));

  for (const fraction of [0.15, 0.5, 0.85]) {
    const x = box.x + box.width * fraction;
    const y = box.y + box.height / 2;
    await page.mouse.move(x - 30, y - 20);
    await page.mouse.move(x, y, { steps: 5 });
    const preview = page.getByTestId('reader-rail-preview');
    await expect(preview).toBeVisible();
    await expect
      .poll(async () => {
        const rect = (await preview.boundingBox())!;
        return Math.abs(rect.x + rect.width / 2 - x);
      })
      .toBeLessThan(2);
  }
});
