import { expect } from '@playwright/test';
import {
  MANGADEX_APP_MANGA_ID,
  settledBox,
  showReaderControls,
  stubCapableHardware,
  test,
  throughViewSheet,
} from './helpers.js';

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 900, height: 700 },
  { width: 390, height: 844 },
  { width: 1440, height: 480 },
  { width: 1440, height: 1600 },
]) {
  test(`reader sheet paints all visible controls at ${viewport.width}x${viewport.height}`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
    await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click();
    await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
    await showReaderControls(page);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await throughViewSheet(page);
    const sheet = page.getByRole('dialog', { name: 'Reader settings' });
    await expect(sheet).toBeVisible();
    // The quick settings sheet is stage material at every viewport (§7.6, O4),
    // never the app's thick glass.
    await expect(sheet.locator('[data-glass-tier="stage"]')).toBeVisible();
    await expect(sheet).toHaveCSS('opacity', '1');
    if (viewport.width === 900) {
      await page.evaluate(() => {
        document.documentElement.dataset.transparency = 'solid';
      });
      // The reader sheet paints the stage tier (§7.6, O4); the solid resolution
      // still drops its blur and repaints the opaque stage fill.
      await expect(sheet.locator('[data-glass-tier="stage"]')).toHaveCSS('backdrop-filter', 'none');
      await expect(sheet.locator('[data-glass-tier="stage"]')).toHaveCSS(
        'background-color',
        'rgb(16, 16, 18)',
      );
    }
    for (const fraction of [0, 0.5, 1]) {
      // Fixed layout: the header and footer stay put while the body scrolls between them.
      await sheet.locator('[data-slot="sheet-body"]').evaluate((el, position) => {
        el.scrollTop = (el.scrollHeight - el.clientHeight) * position;
      }, fraction);
      const close = sheet.getByRole('button', { name: 'Close', exact: true });
      const closeGeometry = await close.evaluate((button) => {
        const rect = button.getBoundingClientRect();
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2,
        );
        return { top: rect.top, bottom: rect.bottom, hit: hit !== null && button.contains(hit) };
      });
      expect(closeGeometry.top).toBeGreaterThanOrEqual(0);
      expect(closeGeometry.bottom).toBeLessThanOrEqual(viewport.height);
      expect(closeGeometry.hit).toBe(true);
      await close.click({ trial: true });
      const geometry = await sheet.evaluate((el) => {
        const surface = el.querySelector<HTMLElement>('[data-glass-tier="stage"]')!;
        const body = el.querySelector<HTMLElement>('[data-slot="sheet-body"]')!;
        const bounds = surface.getBoundingClientRect();
        const viewport = el.getBoundingClientRect();
        const bodyBounds = body.getBoundingClientRect();
        const controls = [...el.querySelectorAll<HTMLElement>('fieldset, input, button')]
          .filter((node) => surface.contains(node))
          .map((node) => ({ rect: node.getBoundingClientRect(), inBody: body.contains(node) }))
          .map(({ rect, inBody }) => {
            const clip = inBody ? bodyBounds : viewport;
            const top = Math.max(rect.top, clip.top, viewport.top);
            const bottom = Math.min(rect.bottom, clip.bottom, viewport.bottom);
            return { top, bottom, visible: bottom > top };
          })
          .filter((rect) => rect.visible);
        return {
          surfaceTop: bounds.top,
          surfaceBottom: bounds.bottom,
          controls: controls.map((rect) => ({ top: rect.top, bottom: rect.bottom })),
        };
      });
      expect(geometry.controls.length).toBeGreaterThan(0);
      for (const control of geometry.controls) {
        expect(geometry.surfaceTop).toBeLessThanOrEqual(control.top + 1);
        expect(geometry.surfaceBottom).toBeGreaterThanOrEqual(control.bottom - 1);
      }
      await page.screenshot({ path: testInfo.outputPath(`reader-${fraction}.png`) });
    }
    const padding = await sheet.evaluate((el) => {
      const last = [...el.querySelectorAll('a')].find((link) =>
        link.textContent?.includes('More settings'),
      )!;
      return el.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
    });
    expect(padding).toBeGreaterThanOrEqual(23);
    if (viewport.height === 480) {
      await sheet.getByRole('button', { name: 'Close', exact: true }).click();
    } else {
      await page.keyboard.press('Escape');
    }
    await expect(sheet).toBeHidden();
  });
}

test('Given the reader settings sheet, When it is closed, Then its exit transition runs before unmounting', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click();
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
  await showReaderControls(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Reader settings' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveCSS('opacity', '1');

  // Record every frame of the close, including the frame the popup leaves on.
  await page.evaluate(() => {
    const frames: { opacity: number; transform: string }[] = [];
    let count = 0;
    const tick = () => {
      const dialog = document.querySelector('[role="dialog"][aria-label="Reader settings"]');
      if (!dialog) return;
      const style = getComputedStyle(dialog);
      frames.push({ opacity: Number(style.opacity), transform: style.transform });
      count += 1;
      if (count < 45) requestAnimationFrame(tick);
    };
    (window as unknown as { __sheetCloseFrames?: typeof frames }).__sheetCloseFrames = frames;
    requestAnimationFrame(tick);
  });

  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden({ timeout: 2_000 });

  const frames = await page.evaluate(
    () =>
      (
        window as unknown as {
          __sheetCloseFrames?: { opacity: number; transform: string }[];
        }
      ).__sheetCloseFrames ?? [],
  );
  const identity = ['none', 'matrix(1, 0, 0, 1, 0, 0)'];
  expect(frames.some(({ opacity }) => opacity > 0 && opacity < 1)).toBe(true);
  expect(frames.every(({ transform }) => identity.includes(transform))).toBe(true);
});

test('mobile More and library filters retain their sheet surface and close controls', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addStyleTag({
    content: '[role="dialog"] .safe-area-bottom { padding-bottom: 32px; }',
  });
  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  const more = page.getByRole('dialog', { name: 'More' });
  await expect(more.getByRole('link').first()).toBeVisible();
  await expect(more.locator('[data-sheet-surface="solid"]')).toBeVisible();
  // While it slides in, its boxes are at fractions of a pixel and 52 can read as 51.99994.
  await expect(more).toHaveCSS('transform', 'none');
  const morePadding = await more.evaluate((el) => {
    const surface = el.querySelector<HTMLElement>('[data-sheet-surface="solid"]')!;
    const last = [...surface.querySelectorAll('a')].at(-1)!;
    return surface.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
  });
  expect(morePadding).toBeGreaterThanOrEqual(52);
  await page.screenshot({ path: testInfo.outputPath('mobile-more.png') });
  await more.getByRole('button', { name: 'Close' }).click();
  await expect(more).toBeHidden();

  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('In library', { exact: true })).toBeVisible();
  await page.goto('/library');
  await page.getByRole('button', { name: /filters/i }).click();
  const filters = page.getByRole('dialog', { name: 'Filters' });
  // Status is a chip group in the sheet now (W3.3): radios, "All statuses" pinned first.
  await expect(filters.getByRole('radio', { name: 'All statuses' })).toBeVisible();
  await expect(filters.getByRole('radio', { name: 'Reading' })).toBeVisible();
  await expect(filters.locator('[data-glass-tier="thick"]')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('library-filters.png') });
  await page.keyboard.press('Escape');
  await expect(filters).toBeHidden();
});

test('Given a bottom sheet taller than the screen, Then it stops 14% down and a lower cap wins', async ({
  page,
  quickOnboarding,
}) => {
  const height = 420;
  await page.setViewportSize({ width: 390, height });
  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  const more = page.getByRole('dialog', { name: 'More' });
  const box = await settledBox(more);
  // The content really is taller than the cap.
  expect(await more.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
  expect(box.y).toBeGreaterThanOrEqual(height * 0.14 - 0.5);
  expect(box.y).toBeLessThanOrEqual(height * 0.14 + 0.5);

  // `max-h-5/6` is what the chapter language sheet asks for.
  await more.evaluate((el) => el.classList.add('max-h-5/6'));
  expect((await settledBox(more)).height).toBeCloseTo((height * 5) / 6, 0);
});

test('Given a bottom sheet with a description, Then 16px follow it when it shows and none when it does not', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  const more = page.getByRole('dialog', { name: 'More' });
  await settledBox(more);
  // Only screen readers get this one: the rows follow the title.
  const [title, row] = await Promise.all([
    more.getByRole('heading', { name: 'More' }).boundingBox(),
    more.getByRole('button', { name: /^Theme: / }).boundingBox(),
  ]);
  expect(row!.y - (title!.y + title!.height)).toBeCloseTo(0, 0);
  await page.keyboard.press('Escape');
  await expect(more).toHaveCount(0);

  await page.goto('/search');
  await page.getByRole('button', { name: /^Filters/ }).click();
  const filters = page.getByRole('dialog', { name: 'Filters' });
  await settledBox(filters);
  const gap = await filters.locator('[data-slot="sheet-header"]').evaluate((header) => {
    const description = header.querySelector('p')!;
    const padding = Number.parseFloat(getComputedStyle(description).paddingBottom);
    const textBottom = description.getBoundingClientRect().bottom - padding;
    return header.nextElementSibling!.getBoundingClientRect().top - textBottom;
  });
  expect(gap).toBeCloseTo(16, 0);
});

test('design system dialog opens and closes without changing its surface', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/design-system');
  await page.getByTestId('dialog-trigger').click();
  const dialog = page.getByRole('dialog', { name: 'A focused decision' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-glass-tier="thick"]')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await expect(dialog).toBeHidden();
});

test('Given the reader settings sheet, Then the scope spans the body inset, selected tiles ring on keyboard focus and a swatch scrolls into view', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click();
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });
  await showReaderControls(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await throughViewSheet(page);
  const sheet = page.getByRole('dialog', { name: 'Reader settings' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveCSS('opacity', '1');

  const panel = sheet.locator('[data-sheet-surface="reader"]');
  await expect(panel).toHaveCSS('border-top-left-radius', '22px');
  await expect(panel).toHaveCSS('background-color', 'rgba(16, 16, 18, 0.94)');
  const header = sheet.locator('[data-slot="sheet-header"]');
  const footer = sheet.locator('[data-slot="sheet-footer"]');
  const body = sheet.locator('[data-slot="sheet-body"]');
  const scope = sheet.getByRole('radiogroup', { name: 'Applies to' });
  const reading = sheet.getByRole('radiogroup', { name: 'Reading mode' });
  const close = sheet.getByRole('button', { name: 'Close', exact: true });
  const [panelBox, headerBox, footerBox, scopeBox, readingBox, closeBox, titleBox] =
    await Promise.all([
      panel.boundingBox(),
      header.boundingBox(),
      footer.boundingBox(),
      scope.boundingBox(),
      reading.boundingBox(),
      close.boundingBox(),
      sheet.getByRole('heading', { name: 'Reader settings' }).boundingBox(),
    ]);
  if (
    panelBox === null ||
    headerBox === null ||
    footerBox === null ||
    scopeBox === null ||
    readingBox === null ||
    closeBox === null ||
    titleBox === null
  ) {
    throw new Error('reader sheet geometry missing');
  }
  // Full-width scope aligned to the body's 20px inset.
  expect(Math.abs(scopeBox.x - readingBox.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(scopeBox.width - readingBox.width)).toBeLessThanOrEqual(1);
  // Full-bleed header/footer hairlines span the panel's inner width.
  expect(Math.abs(headerBox.width - (panelBox.width - 2))).toBeLessThanOrEqual(1);
  expect(Math.abs(footerBox.width - (panelBox.width - 2))).toBeLessThanOrEqual(1);
  // 44px close in the title row, vertically centred on the title.
  expect(Math.round(closeBox.width)).toBe(44);
  expect(Math.round(closeBox.height)).toBe(44);
  expect(
    Math.abs(closeBox.y + closeBox.height / 2 - (titleBox.y + titleBox.height / 2)),
  ).toBeLessThanOrEqual(1.5);

  // Keyboard focus rings stay visible on the selected (white) scope tile.
  const selectedScope = sheet.getByRole('radio', { name: 'This title', exact: true });
  await expect(selectedScope).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await selectedScope.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  const scopeShadow = await selectedScope.evaluate((el) => getComputedStyle(el).boxShadow);
  expect(scopeShadow).not.toBe('none');
  expect(scopeShadow).toContain('255, 255, 255');

  // The selected Fit tile (stage RadioCard) rings its whole label.
  await body.evaluate((el) => {
    el.scrollTop = 0;
  });
  const selectedFit = sheet
    .getByRole('radiogroup', { name: 'Page fit' })
    .getByRole('radio', { name: 'Auto', exact: true });
  await selectedFit.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  const fitTile = selectedFit.locator('xpath=ancestor::label');
  const fitShadow = await fitTile.evaluate((el) => getComputedStyle(el).boxShadow);
  expect(fitShadow).not.toBe('none');
  expect(fitShadow).toContain('255, 255, 255');

  // Focusing the custom swatch scrolls the body until it is visible.
  const bodyBox = (await body.boundingBox())!;
  const custom = sheet.getByRole('radio', { name: 'Custom', exact: true });
  const customLabel = custom.locator('xpath=ancestor::label');
  await body.evaluate((el) => {
    el.scrollTop = 0;
  });
  const beforeFocus = (await customLabel.boundingBox())!;
  expect(beforeFocus.y + beforeFocus.height).toBeGreaterThan(bodyBox.y + bodyBox.height);
  await custom.focus();
  await expect
    .poll(async () => {
      const rect = (await customLabel.boundingBox())!;
      return rect.y >= bodyBox.y - 2 && rect.y + rect.height <= bodyBox.y + bodyBox.height + 2;
    })
    .toBe(true);
  const scrolled = await body.evaluate((el) => el.scrollTop);
  expect(scrolled).toBeGreaterThan(0);

  // More settings is its own full-width outlined stage row at the bottom of the body.
  const more = sheet.getByRole('link', { name: 'More settings' });
  await expect(more).toHaveCSS('border-top-width', '1px');
  const [moreBox, bodyContentBox] = await Promise.all([
    more.boundingBox(),
    body.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        x: rect.x + Number.parseFloat(style.paddingLeft),
        width:
          rect.width - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight),
      };
    }),
  ]);
  if (moreBox === null) throw new Error('More settings link missing');
  expect(Math.abs(moreBox.x - bodyContentBox.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(moreBox.width - bodyContentBox.width)).toBeLessThanOrEqual(1);
});
