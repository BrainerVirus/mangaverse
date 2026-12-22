import { expect, type Page } from '@playwright/test';
import { MANGADEX_APP_MANGA_ID, showReaderControls, stubCapableHardware, test } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

async function openReader(page: Page) {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Ch\. 1 - The Summoner/ }).click();
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });
  await showReaderControls(page);
}

test('Given the reader chrome, Then it is one 24px stage plate per bar with flat, neutral controls', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReader(page);
  await page.waitForTimeout(600);
  await page.screenshot({ path: testInfo.outputPath('reader-chrome-1440.png') });

  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  const stage = page.getByTestId('reader-surface');

  // The stage itself stays the reader's own setting: black here, independent of the app theme.
  await expect(stage).toHaveCSS('background-color', 'rgb(0, 0, 0)');

  // No ambient wash, cover glow or gradient band inside the reader.
  await expect(page.locator('[data-ambient-backdrop]')).toHaveCount(0);
  await expect(page.locator('[data-cover-glow]')).toHaveCount(0);
  await expect(page.getByTestId('reader-chrome-gradient')).toHaveCount(0);

  // Split Plates: one stage plate per bar. The top plate sits at the top with the title and the
  // view toggle, a separate bottom plate sits at the bottom with the rail; nothing nests.
  const top = page.getByTestId('reader-chrome-plate-top');
  const bottom = page.getByTestId('reader-chrome-plate-bottom');
  await expect(page.getByTestId('reader-chrome-stage')).toHaveCount(0);
  for (const plate of [top, bottom]) {
    await expect(plate.locator('[data-glass-tier]')).toHaveCount(1);
    const surface = plate.locator('[data-glass-tier="stage"]');
    await expect(plate).toBeVisible();
    await expect(surface).toHaveCSS('border-radius', '24px');
    await expect(surface).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.78)');
    await expect
      .poll(() => surface.evaluate((element) => getComputedStyle(element).backdropFilter))
      .not.toBe('none');
  }
  const topBox = await top.boundingBox();
  const bottomBox = await bottom.boundingBox();
  if (topBox === null || bottomBox === null) throw new Error('a chrome plate has no box');
  // The top plate hugs the top, the bottom plate the bottom, with the stage clear between.
  expect(topBox.y).toBeLessThan(24);
  expect(900 - (bottomBox.y + bottomBox.height)).toBeLessThan(24);
  expect(bottomBox.y).toBeGreaterThan(topBox.y + topBox.height + 200);
  expect(topBox.x).toBeGreaterThanOrEqual(8);
  expect(topBox.x + topBox.width).toBeLessThanOrEqual(1440 - 8);
  expect(bottomBox.x).toBeGreaterThanOrEqual(8);
  expect(bottomBox.x + bottomBox.width).toBeLessThanOrEqual(1440 - 8);
  await expect(top.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
  await expect(bottom.getByRole('slider', { name: 'Page slider' })).toBeVisible();
  // The top bar's controls keep the same distance to its plate above and below.
  const topPlate = (await top.locator('[data-glass-tier]').boundingBox())!;
  const control = (await top.getByRole('button', { name: 'Settings', exact: true }).boundingBox())!;
  const above = control.y - topPlate.y;
  const below = topPlate.y + topPlate.height - (control.y + control.height);
  expect(above).toBeGreaterThanOrEqual(6);
  expect(Math.abs(above - below)).toBeLessThanOrEqual(0.5);
  // No bordered chips or badges on the bar.
  await expect(toolbar.locator('[data-slot="badge"]')).toHaveCount(0);
  await expect(toolbar.getByRole('button', { name: 'Previous chapter' })).toBeVisible();
  await expect(toolbar.getByRole('button', { name: 'Next chapter' })).toBeVisible();

  // Neutral control hover: a white tint of the stage ink, never a coral tint.
  const next = toolbar.getByRole('button', { name: 'Next page' });
  await next.hover();
  await expect
    .poll(() => next.evaluate((element) => getComputedStyle(element).backgroundColor))
    .toMatch(
      /^(rgba\(255, 255, 255, 0\.1\)|color\(srgb 1 1 1 \/ 0\.1\)|oklab\(0\.99[0-9]+ [0-9.e-]+ [0-9.e-]+ \/ 0\.1\))$/,
    );

  // From 1100px the view toggle shows its labels next to the icons.
  await expect(
    toolbar
      .getByRole('group', { name: 'View' })
      .getByRole('button', { name: 'Strip', exact: true })
      .getByText('Strip', { exact: true }),
  ).toBeVisible();

  // The progress rail keeps its neutral white fill and thumb.
  await expect(toolbar.getByTestId('reader-rail-fill')).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  );
  await expect(toolbar.getByTestId('reader-rail-thumb')).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  );
});

test('Given a phone, Then the chrome is two bottom rows, each on its own inset stage plate', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openReader(page);
  await page.waitForTimeout(600);
  await page.screenshot({ path: testInfo.outputPath('reader-chrome-390.png') });

  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  const plates = [
    page.getByTestId('reader-chrome-plate-phone-rail'),
    page.getByTestId('reader-chrome-plate-phone-actions'),
  ];
  for (const plate of plates) {
    const surface = plate.locator('[data-glass-tier="stage"]');
    await expect(plate).toBeVisible();
    await expect(surface).toHaveCSS('border-radius', '24px');
    const box = await plate.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(16);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390 - 16);
    // Bottom-anchored (§7.6): both plates sit in the last 140px of the viewport.
    expect(box!.y + box!.height).toBeGreaterThan(844 - 140);
  }
  // The rail plate sits above the actions plate, and the two together are the
  // 112px band plus the wrapper's bottom breathing room and the safe inset.
  const railBox = await plates[0]!.boundingBox();
  const actionsBox = await plates[1]!.boundingBox();
  expect(railBox!.y).toBeLessThan(actionsBox!.y);
  const bandHeight = actionsBox!.y + actionsBox!.height - railBox!.y;
  expect(bandHeight).toBeGreaterThanOrEqual(112);
  expect(bandHeight).toBeLessThanOrEqual(140);

  // Row 1: the full-width rail with its page counter. Row 2: the five controls.
  await expect(toolbar.getByRole('slider', { name: 'Page slider' })).toBeVisible();
  await expect(page.getByTestId('reader-phone-page-count')).toBeVisible();
  for (const name of [
    'Previous chapter',
    'Settings',
    'Chapters',
    'More reader controls',
    'Next chapter',
  ]) {
    await expect(toolbar.getByRole('button', { name, exact: true })).toBeVisible();
  }
  // Mouse-only controls stay desktop-only.
  await expect(toolbar.getByRole('button', { name: 'Previous page' })).toBeHidden();
  await expect(toolbar.getByRole('button', { name: 'Next page' })).toBeHidden();
  // The `md` plate is not rendered at this width; the round exit floats top-left instead.
  await expect(page.getByTestId('reader-chrome-stage')).toHaveCount(0);
  await expect(page.getByTestId('reader-exit')).toBeVisible();
  // Symmetric insets: both plates keep the same gap to each screen edge.
  for (const plate of plates) {
    const box = (await plate.boundingBox())!;
    expect(Math.abs(box.x - (390 - box.x - box.width))).toBeLessThanOrEqual(1);
  }
});

test('Given reduced motion and solid transparency, Then the chrome still shows without coral', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReader(page);
  await page.evaluate(() => document.documentElement.setAttribute('data-transparency', 'solid'));

  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  await expect(toolbar).toHaveCSS('opacity', '1');
  const surface = page
    .getByTestId('reader-chrome-plate-bottom')
    .locator('[data-glass-tier="stage"]');
  await expect(surface).toHaveCSS('border-radius', '24px');
  await expect
    .poll(() => surface.evaluate((element) => getComputedStyle(element).backdropFilter))
    .toBe('none');
  await expect
    .poll(() => surface.evaluate((element) => getComputedStyle(element).backgroundColor))
    .toBe('rgba(0, 0, 0, 0.88)');
  await expect(toolbar.getByRole('button', { name: 'Next page' })).toHaveCSS(
    'color',
    'rgb(255, 255, 255)',
  );
});

test('Given keyboard focus on the chrome, Then each control rings in stage ink and the phone rail stays inside its plate', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReader(page);
  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });

  // Keyboard focus (`:focus-visible`), as a reader gets it: the key moves focus onto the control.
  // The theme's `--ring` (and the Button's white offset) never reaches the stage chrome: the
  // ring is the stage foreground, with a transparent gap rather than a white halo.
  const settings = toolbar.getByRole('button', { name: 'Settings', exact: true });
  await settings.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect
    .poll(() => settings.evaluate((element) => getComputedStyle(element).boxShadow))
    .toMatch(/rgba\(0, 0, 0, 0\) 0px 0px 0px 2px, rgb\(255, 255, 255\) 0px 0px 0px 4px/);

  // The view items draw the same stage-ink ring, not the browser's default blue outline. The
  // group's one tab stop is its pressed item.
  const mode = toolbar.getByRole('button', { name: /^(Single|Double|Strip)$/, pressed: true });
  await mode.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowRight');
  await expect(mode).toBeFocused();
  await expect(mode).toHaveCSS('outline-style', 'none');
  // Read at once, not polled: focus does not fade in.
  expect(await mode.evaluate((element) => getComputedStyle(element).boxShadow)).toMatch(
    /rgb\(255, 255, 255\) 0px 0px 0px 2px/,
  );
  await expect(mode).toHaveCSS('font-size', '14px');

  await page.setViewportSize({ width: 390, height: 844 });
  const plate = await page.getByTestId('reader-chrome-plate-phone-rail').boundingBox();
  const rail = await toolbar.getByRole('slider', { name: 'Page slider' }).boundingBox();
  if (plate === null || rail === null) throw new Error('phone chrome has no box');
  // The rail spans the plate's width (the counter follows it), never running into
  // the plate's rounded end.
  expect(rail.x).toBeGreaterThanOrEqual(plate.x);
  expect(rail.x + rail.width).toBeLessThanOrEqual(plate.x + plate.width);
  expect(rail.width).toBeGreaterThan(plate.width * 0.5);
});

test('Given the reader, When ? is pressed, Then the shortcuts help opens on the stage tone and Escape closes it', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReader(page);

  await page.keyboard.press('?');
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(help).toBeVisible();
  await expect(help.getByRole('region', { name: 'Navigation' })).toBeVisible();
  await expect(help.getByRole('region', { name: 'Chrome' })).toBeVisible();
  await expect(help.getByRole('region', { name: 'Chapter' })).toBeVisible();
  await expect(help.getByText('Show or hide controls')).toBeVisible();
  // Stage material in both app themes: the panel is stage glass, whatever the theme.
  const surface = help.locator('[data-glass-tier="stage"]').first();
  await expect(surface).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.78)');
  await page.screenshot({ path: testInfo.outputPath('reader-shortcuts-help.png') });

  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
  // Reading still works after the help: arrows page again.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('toolbar', { name: 'Reader controls' })).toBeVisible();
});

test('Given the quick settings, When opened, Then the sheet paints the stage tier in both app themes', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReader(page);

  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  await toolbar.getByRole('button', { name: 'Settings', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Reader settings' });
  await expect(sheet).toBeVisible();
  // Let the slide-in tween reach its rest position before measuring the plate.
  await page.waitForTimeout(450);
  const panel = sheet.locator('[data-sheet-surface="reader"]').first();
  await expect(panel).toHaveCSS('background-color', 'rgba(16, 16, 18, 0.94)');
  await expect(sheet.getByRole('heading', { name: 'Keyboard' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'All shortcuts' })).toBeVisible();
  // The right stage sheet is an inset plate (12px from the edge), at most max-w-md (448px),
  // fully rounded, with the scope first and the stage (Inter) heading.
  const sheetBox = (await sheet.boundingBox())!;
  expect(sheetBox.width).toBeLessThanOrEqual(448);
  expect(Math.abs(1440 - (sheetBox.x + sheetBox.width) - 12)).toBeLessThanOrEqual(1);
  expect(Math.abs(sheetBox.y - 12)).toBeLessThanOrEqual(1);
  expect(Math.abs(900 - (sheetBox.y + sheetBox.height) - 12)).toBeLessThanOrEqual(1);
  await expect(panel).toHaveCSS('border-radius', '20px');
  await expect(sheet.getByRole('heading', { name: 'Reader settings' })).toHaveCSS(
    'font-family',
    /Inter/,
  );
  await expect(sheet.getByRole('radiogroup').first()).toHaveAccessibleName('Applies to');
  // Selection marks come from stage tokens, never the app theme's primary.
  const fitCheck = sheet
    .getByRole('radiogroup', { name: 'Page fit' })
    .getByRole('radio', { name: 'Auto' })
    .locator('[data-slot="radio-indicator"]');
  await expect(fitCheck).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await page.screenshot({ path: testInfo.outputPath('reader-settings-stage-light.png') });
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // Dark appearance: the stage tier does not follow the app theme (O4).
  await page.goto('/theme');
  await page.getByRole('button', { name: 'Select Minimal Dark theme' }).click();
  await page.waitForTimeout(300);
  await openReader(page);
  const darkToolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  await darkToolbar.getByRole('button', { name: 'Settings', exact: true }).click();
  const darkSheet = page.getByRole('dialog', { name: 'Reader settings' });
  await expect(darkSheet).toBeVisible();
  await expect(darkSheet.locator('[data-sheet-surface="reader"]').first()).toHaveCSS(
    'background-color',
    'rgba(16, 16, 18, 0.94)',
  );
  await page.screenshot({ path: testInfo.outputPath('reader-settings-stage-dark.png') });
});

for (const scheme of ['light', 'dark'] as const) {
  test(`Given a phone in ${scheme} appearance, Then the reader chrome stays on dark stage plates and the stage stays black`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await stubCapableHardware(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/theme');
    await page
      .getByRole('button', {
        name: scheme === 'light' ? 'Select Minimal Light theme' : 'Select Minimal Dark theme',
      })
      .click();
    await page.waitForTimeout(300);
    await openReader(page);
    await page.waitForTimeout(600);
    await page.screenshot({ path: testInfo.outputPath(`reader-chrome-390-${scheme}.png`) });

    const stage = page.getByTestId('reader-surface');
    await expect(stage).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    for (const testId of ['reader-chrome-plate-phone-rail', 'reader-chrome-plate-phone-actions']) {
      const surface = page.getByTestId(testId).locator('[data-glass-tier="stage"]');
      await expect(surface).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.78)');
    }
  });
}

test('Given Spanish, When the reader opens, Then the chrome, shortcuts help and quick settings render from the Spanish catalog', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Switch the app language through the settings UI, then open a chapter.
  await page.goto('/settings/app');
  const locale = page.getByRole('combobox', { name: 'Locale' });
  await expect(locale).toBeVisible({ timeout: 30_000 });
  await locale.click();
  await page.getByRole('option', { name: 'Spanish' }).click();
  await expect(page.getByRole('combobox', { name: 'Idioma de la aplicación' })).toBeVisible();

  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Ch\. 1 - The Summoner/ }).click();
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });
  await page.keyboard.press('h');
  const toolbar = page.getByRole('toolbar', { name: 'Controles del lector' });
  await expect(toolbar).toBeVisible();
  await expect(toolbar.getByRole('button', { name: 'Ajustes', exact: true })).toBeVisible();
  await expect(toolbar.getByRole('button', { name: 'Más controles del lector' })).toBeVisible();
  await expect(
    toolbar.getByRole('button', { name: /^(Individual|Doble|Tira)$/, pressed: true }),
  ).toHaveCount(1);

  // Shortcuts help in Spanish.
  await page.keyboard.press('?');
  const help = page.getByRole('dialog', { name: 'Atajos de teclado' });
  await expect(help).toBeVisible();
  await expect(help.getByRole('region', { name: 'Navegación' })).toBeVisible();
  await expect(help.getByRole('region', { name: 'Controles' })).toBeVisible();
  await expect(help.getByRole('region', { name: 'Capítulo' })).toBeVisible();
  await expect(help.getByText('Mostrar u ocultar controles')).toBeVisible();
  await expect(help.getByText('Página siguiente')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();

  // Quick settings sheet in Spanish.
  await toolbar.getByRole('button', { name: 'Ajustes', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Ajustes del lector' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('Los cambios se aplican solo a');
  await expect(sheet.getByRole('radio', { name: 'Este título', checked: true })).toBeVisible();
  await expect(sheet.getByRole('heading', { name: 'Lectura' })).toBeVisible();
  await expect(sheet.getByText('Modo de lectura')).toBeVisible();
  await expect(sheet.getByRole('radio', { name: 'De derecha a izquierda' })).toBeVisible();
  await expect(sheet.getByRole('heading', { name: 'Teclado' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: /Todos los atajos/ })).toBeVisible();
});
