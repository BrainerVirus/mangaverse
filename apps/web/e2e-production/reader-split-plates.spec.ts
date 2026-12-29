import { expect, type Page } from '@playwright/test';
import {
  MANGADEX_APP_MANGA_ID,
  settledBox,
  showReaderControls,
  stubCapableHardware,
  test,
} from './helpers.js';

test.describe.configure({ timeout: 120_000 });

/** The approved Split Plates frames: phone, tablet and desktop. */
const WIDTHS = [
  { width: 390, height: 844 },
  { width: 834, height: 1112 },
  { width: 1440, height: 900 },
] as const;

/** Bottom deck vertical enter/exit travel (`READER_DECK_TRAVEL_PX` in `@app/design-system/motion`). */
const READER_DECK_TRAVEL_PX = 20;

async function openReader(page: Page) {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click();
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });
}

/** Where the stage paints the page: the page box and the zoom layer, rounded to the pixel. */
async function stageFrame(page: Page) {
  const box = await settledBox(page.getByTestId('reader-page-box').first());
  const zoom = await settledBox(page.getByTestId('reader-zoom-layer'));
  const round = (value: number) => Math.round(value);
  return {
    page: [box.x, box.y, box.width, box.height].map(round),
    zoom: [zoom.x, zoom.y, zoom.width, zoom.height].map(round),
  };
}

async function noHorizontalOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
}

for (const { width, height } of WIDTHS) {
  test(`Given ${width}px, When the chrome toggles, Then the stage frame does not move and the chrome stays in bounds`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await stubCapableHardware(page);
    await page.setViewportSize({ width, height });
    await openReader(page);

    const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
    const hidden = await stageFrame(page);
    const reducedMotion = await page.evaluate(
      () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    );
    const deckTravel = reducedMotion ? 0 : READER_DECK_TRAVEL_PX;
    const plateIds =
      width >= 768
        ? (['reader-chrome-plate-top', 'reader-chrome-plate-bottom'] as const)
        : (['reader-chrome-plate-phone-deck'] as const);
    const chromePlates = async () =>
      Object.fromEntries(
        await Promise.all(
          plateIds.map(async (id) => {
            const box = await page.getByTestId(id).boundingBox();
            return [
              id,
              box === null
                ? null
                : {
                    x: Math.round(box.x),
                    y: Math.round(box.y),
                    width: Math.round(box.width),
                    height: Math.round(box.height),
                  },
            ] as const;
          }),
        ),
      );
    const platesHidden = await chromePlates();
    await page.screenshot({ path: testInfo.outputPath(`chrome-hidden-${width}.png`) });

    await showReaderControls(page);
    await expect(toolbar).toHaveAttribute('aria-hidden', 'false');
    await expect
      .poll(() =>
        page.locator('[data-reader-deck-motion]').evaluate((el) => {
          const style = getComputedStyle(el);
          return Number(style.opacity) === 1 && Math.abs(new DOMMatrix(style.transform).f) < 0.5;
        }),
      )
      .toBe(true);
    // The chrome repaints over the stage; the page art, tap zones and zoom layer stay put.
    expect(await stageFrame(page)).toEqual(hidden);
    // Top plate fades in place (y unchanged); the bottom deck/plate glides up by
    // READER_DECK_TRAVEL_PX (0px under reduced motion) and settles cleanly in bounds (#948).
    const platesVisible = await chromePlates();
    const expectedVisible = Object.fromEntries(
      plateIds.map((id) => {
        const box = platesHidden[id];
        if (box === null || box === undefined) return [id, box];
        const isBottomDeck =
          id === 'reader-chrome-plate-bottom' || id === 'reader-chrome-plate-phone-deck';
        return [id, isBottomDeck ? { ...box, y: box.y - deckTravel } : box];
      }),
    );
    expect(platesVisible).toEqual(expectedVisible);
    for (const id of plateIds) {
      const box = platesVisible[id];
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(height);
    }
    await page.screenshot({ path: testInfo.outputPath(`chrome-visible-${width}.png`) });

    // Every chrome control fits the viewport and keeps a 44px target. The filmstrip's frames scroll
    // sideways past the edge, so the strip itself is what has to fit.
    for (const button of await toolbar.locator('button:not(fieldset button)').all()) {
      if (!(await button.isVisible())) continue;
      const box = await settledBox(button);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    await noHorizontalOverflow(page);

    // Hiding again leaves the same frame. The hidden toolbar is inert and
    // aria-hidden, so query it structurally rather than by accessible role.
    await page.keyboard.press('h');
    const hiddenToolbar = page.locator('[role="toolbar"][aria-label="Reader controls"]');
    await expect(hiddenToolbar).toHaveAttribute('aria-hidden', 'true');
    expect(await stageFrame(page)).toEqual(hidden);
    expect(errors).toEqual([]);
  });
}

test('Given the strip, When the settings sheet opens, Then the strip gap shows and Layout is disabled with its reason', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReader(page);
  await showReaderControls(page);
  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });

  // Paged: no strip gap, Layout enabled.
  await toolbar.getByRole('button', { name: 'Settings', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Reader settings' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('slider', { name: 'Strip gap' })).toHaveCount(0);
  const layout = sheet.getByRole('radiogroup', { name: 'Page layout' });
  await expect(layout.getByRole('radio', { name: 'Single', exact: true })).toBeEnabled();
  // Sticky header and footer around a scrolling body.
  await expect(sheet.locator('[data-slot="sheet-body"]')).toHaveCSS('overflow-y', 'auto');
  await expect(sheet.getByRole('button', { name: 'Done' })).toBeVisible();
  // The side sheet is an inset stage plate; its heading stays Inter inside the app theme.
  await expect(sheet.getByRole('heading', { name: 'Reader settings' })).toHaveCSS(
    'font-family',
    /Inter/,
  );
  const sideBox = await settledBox(sheet);
  expect(Math.abs(sideBox.x + sideBox.width - (1440 - 12))).toBeLessThanOrEqual(1);
  await expect(sheet.locator('[data-sheet-surface="reader"]').first()).toHaveCSS(
    'border-radius',
    '20px',
  );
  await page.screenshot({ path: testInfo.outputPath('settings-paged-1440.png') });

  // Background swatches: one radio group, arrow keys move the choice.
  const black = sheet.getByRole('radio', { name: 'Black' });
  await expect(black).toBeChecked();
  await black.focus();
  await page.keyboard.press('ArrowRight');
  await expect(sheet.getByRole('radio', { name: 'Stage' })).toBeChecked();
  await expect(page.getByTestId('reader-surface')).toHaveCSS('background-color', 'rgb(12, 11, 10)');
  await page.keyboard.press('ArrowLeft');
  await expect(black).toBeChecked();

  // Done closes the sheet and returns focus to Settings.
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toBeHidden();
  await expect(toolbar.getByRole('button', { name: 'Settings', exact: true })).toBeFocused();

  // Strip: the gap appears with its px value; Layout is disabled with a reason.
  await toolbar.getByRole('button', { name: 'Strip', exact: true }).click();
  await expect(page.getByTestId('reader-scroll-view')).toBeVisible({ timeout: 20_000 });
  await toolbar.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('slider', { name: 'Strip gap' })).toHaveAttribute(
    'aria-valuetext',
    /^\d+px$/,
  );
  await expect(layout.getByRole('radio', { name: 'Single', exact: true })).toBeDisabled();
  await expect(sheet).toContainText('Layout applies to paged reading.');
  await page.screenshot({ path: testInfo.outputPath('settings-strip-1440.png') });
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});

test('Given a phone, When the settings sheet opens, Then it is a bottom sheet with a grab handle up to 85svh', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openReader(page);
  await showReaderControls(page);

  await page
    .getByRole('toolbar', { name: 'Reader controls' })
    .getByRole('button', { name: 'Settings', exact: true })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Reader settings' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('reader-settings-grab')).toBeVisible();
  const box = await settledBox(sheet);
  expect(Math.round(box.y + box.height)).toBe(844);
  expect(box.x).toBe(0);
  expect(box.width).toBe(390);
  expect(box.height).toBeLessThanOrEqual(Math.ceil(844 * 0.85));
  // The bottom sheet has the stage top radius and no bottom corners.
  const surface = sheet.locator('[data-glass-tier="stage"]').first();
  await expect(surface).toHaveCSS('border-top-left-radius', '22px');
  await expect(surface).toHaveCSS('border-bottom-left-radius', '0px');
  // The scope comes first and the footer stays in view while the body scrolls.
  await expect(sheet.getByRole('radiogroup').first()).toHaveAccessibleName('Applies to');
  await expect(sheet.getByRole('button', { name: 'Done' })).toBeInViewport();
  await noHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('settings-bottom-sheet-390.png') });
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});
