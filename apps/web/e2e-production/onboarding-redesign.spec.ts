import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

import { clickContinue, openOnboarding, signInOnLanding, test } from './helpers.js';

/**
 * Onboarding Option A (Focused Flow) real-surface probe: the chromeless layout,
 * all six steps, live theme re-theming, the content-language combobox and its
 * validation, the Ready summary, at phone, tablet and desktop widths across the
 * manga themes. Screenshots land in ONBOARDING_SHOT_DIR when set (scratch in
 * worker runs) and always attach to the report.
 */
test.describe.configure({ timeout: 180_000 });

const SHOT_DIR = process.env.ONBOARDING_SHOT_DIR;
if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true });

const THEMES = [
  { id: 'hanko-pop', name: 'Hanko Pop', pet: 'pon' },
  { id: 'sumi-tone', name: 'Sumi & Tone', pet: 'sumi' },
  { id: 'sumi-glass', name: 'Sumi Glass', pet: 'kiri' },
  { id: 'gekiga', name: 'Gekiga', pet: 'onimaru' },
  { id: 'shojo-bloom', name: 'Shōjo Bloom', pet: 'momo' },
  { id: 'neon-yatai', name: 'Neon Yatai', pet: 'kon' },
  { id: 'mecha-draft', name: 'Mecha Draft', pet: 'kiko' },
] as const;

async function shot(page: Page, name: string) {
  if (!SHOT_DIR) return;
  // Let a 140ms theme/selection colour transition settle before capturing.
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOT_DIR, `${name}.png`), fullPage: false });
}

async function expectNoOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => {
    const main = document.querySelector('[data-onboarding-scroller]');
    return {
      doc: document.documentElement.scrollWidth - window.innerWidth,
      main: main === null ? 0 : main.scrollWidth - main.clientWidth,
    };
  });
  expect(overflow.doc, `${label}: document horizontal overflow`).toBeLessThanOrEqual(1);
  expect(overflow.main, `${label}: scroller horizontal overflow`).toBeLessThanOrEqual(1);
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

/**
 * The onboarding pet art stays clipped to its SVG and above the step heading, so no burst line or
 * prop escapes into the copy on any frame.
 */
async function expectPetContained(page: Page, scene: 'welcome' | 'ready'): Promise<void> {
  const geometry = await page.evaluate((sceneName) => {
    const svg = document.querySelector(`[data-slot="theme-pet"][data-scene="${sceneName}"]`);
    const step = document.querySelector('[data-onboarding-step-content]');
    if (!(svg instanceof SVGSVGElement) || !(step instanceof HTMLElement)) return null;
    const svgBox = svg.getBoundingClientRect();
    const heading = step.querySelector('h1, h2');
    const headingBox = heading?.getBoundingClientRect() ?? null;
    const outside = Array.from(
      svg.querySelectorAll('.il-lines line, .il-fig, .il-balloon, .il-panel, .il-stamp, .il-drop'),
    ).flatMap((element) => {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return [];
      const escaped =
        rect.left < svgBox.left - 1.5 ||
        rect.right > svgBox.right + 1.5 ||
        rect.top < svgBox.top - 1.5 ||
        rect.bottom > svgBox.bottom + 1.5;
      return escaped
        ? [
            `${element.tagName.toLowerCase()}.${element.getAttribute('class') ?? ''}@${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.right)},${Math.round(rect.bottom)} vs ${Math.round(svgBox.left)},${Math.round(svgBox.top)},${Math.round(svgBox.right)},${Math.round(svgBox.bottom)}`,
          ]
        : [];
    });
    return {
      overflow: getComputedStyle(svg).overflow,
      svgBottom: svgBox.bottom,
      svgRight: svgBox.right,
      headingTop: headingBox?.top ?? null,
      headingLeft: headingBox?.left ?? null,
      outside,
    };
  }, scene);
  expect(geometry, `${scene}: onboarding pet is present`).not.toBeNull();
  if (geometry === null) return;
  expect(geometry.overflow, `${scene} art clipping`).toBe('hidden');
  const wide = page.viewportSize()!.width >= 1100;
  if (geometry.headingLeft !== null && wide) {
    expect(geometry.svgRight, `${scene} art beside heading`).toBeLessThanOrEqual(
      geometry.headingLeft - 1,
    );
  } else if (geometry.headingTop !== null) {
    expect(geometry.svgBottom, `${scene} art above heading`).toBeLessThanOrEqual(
      geometry.headingTop - 1,
    );
  }
  expect(geometry.outside, `${scene} artwork escaped its art box`).toEqual([]);
}

async function chooseTheme(page: Page, theme: (typeof THEMES)[number], dark: boolean) {
  await page.getByRole('radio', { name: dark ? 'Dark' : 'Light' }).click();
  await page.getByRole('button', { name: `Select ${theme.name} theme` }).click();
  await expect(page.locator('html')).toHaveAttribute('data-pet', theme.pet);
  // Wait for the background preference save to settle before the next interaction or shot.
  await expect(page.locator('[data-appearance-selector]')).not.toHaveAttribute(
    'aria-disabled',
    'true',
    { timeout: 10_000 },
  );
}

const VIEWPORTS = [
  { name: 'phone-390', width: 390, height: 844, theme: THEMES[0], dark: false },
  { name: 'tablet-834', width: 834, height: 1112, theme: THEMES[6], dark: true },
  { name: 'desktop-1440', width: 1440, height: 900, theme: THEMES[5], dark: true },
] as const;

for (const viewport of VIEWPORTS) {
  test(`Given onboarding at ${viewport.width}px in ${viewport.theme.name}, Then the chromeless wizard holds every state without overflow, clipping or console errors`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const errors = collectErrors(page);
    await signInOnLanding(page);
    await openOnboarding(page);

    await expect(page.locator('[data-onboarding-shell]')).toBeVisible();
    await expect(page.locator('[data-app-shell]')).toHaveCount(0);
    await expect(page.locator('aside')).toHaveCount(0);
    await expect(page.locator('[data-mobile-bottom-nav]')).toHaveCount(0);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Welcome to MangaVerse' }),
    ).toBeVisible();
    await expect(page.locator('[data-slot="theme-pet"][data-scene="welcome"]')).toBeVisible();
    await expectPetContained(page, 'welcome');
    // The fan of three illustrated volumes sits beside the pet, inside the art box.
    await expect(
      page.locator('[data-onboarding-pet="welcome"] svg[viewBox="0 0 100 150"]'),
    ).toHaveCount(3);
    // Option B Step-local masthead: no top bar, no texture band, one step label in the body
    // and the six-segment progress rule on the sticky footer's top edge.
    await expect(page.locator('[data-onboarding-header]')).toHaveCount(0);
    await expect(page.locator('[data-onboarding-band]')).toHaveCount(0);
    await expect(page.locator('[data-onboarding-band-body]')).toHaveCount(0);
    await expect(page.locator('[data-onboarding-eyebrow]')).toHaveCount(0);
    await expect(page.locator('[data-onboarding-masthead]')).toBeVisible();
    await expect(page.locator('[data-onboarding-masthead]')).toContainText('MangaVerse');
    await expect(page.locator('[data-onboarding-step-label]')).toHaveCount(1);
    await expect(page.locator('[data-onboarding-step-label]')).toHaveText('Step 1 of 6 · Welcome');
    const progressbar = page.getByRole('progressbar', { name: 'Onboarding progress' });
    await expect(progressbar).toHaveAttribute('aria-valuemin', '1');
    await expect(progressbar).toHaveAttribute('aria-valuenow', '1');
    await expect(progressbar).toHaveAttribute('aria-valuemax', '6');
    await expect(page.locator('[data-onboarding-progress-segment]')).toHaveCount(6);
    const footer = page.locator('[data-onboarding-footer]');
    await expect(footer).toBeVisible();
    await expect(page.getByRole('button', { name: /skip/i })).toHaveCount(0);
    const footerBox = await footer.boundingBox();
    expect(footerBox).not.toBeNull();
    expect(footerBox!.x).toBeGreaterThanOrEqual(-1);
    expect(footerBox!.x + footerBox!.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(footerBox!.y + footerBox!.height).toBeLessThanOrEqual(viewport.height + 1);
    await expectNoOverflow(page, `${viewport.name} welcome`);
    await shot(page, `${viewport.name}-1-welcome`);

    await clickContinue(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Make it yours' })).toBeVisible();
    await expect(page.locator('[data-onboarding-step-label]')).toHaveText(
      'Step 2 of 6 · Appearance',
    );
    await expect(page.locator('[data-onboarding-step-label]')).toHaveCount(1);
    await expect(page.getByRole('button', { name: /^Select .+ theme$/ })).toHaveCount(7);
    await expect(page.getByRole('button', { name: 'Select Hanko Pop theme' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Compact paper previews (book ~150x165), four per row from the sm breakpoint.
    const tile = await page.getByRole('button', { name: 'Select Hanko Pop theme' }).boundingBox();
    expect(tile?.height ?? 0).toBeLessThan(200);
    await expect(page.locator('[data-selected-check]')).toHaveCount(1);

    // Option C radio rows: one Appearance panel of three rows with swatches, one-line
    // explanations, a radio seal and 62px+ targets, with arrow-key roving selection.
    const appearanceGroup = page.getByRole('radiogroup', { name: 'Appearance' });
    await expect(appearanceGroup).toBeVisible();
    for (const [name, description] of [
      ['Light', 'Bright pages, dark ink'],
      ['Dark', 'Low-glare surfaces for night reading'],
      ['System', "Follows your device's light or dark setting"],
    ] as const) {
      const radio = appearanceGroup.getByRole('radio', { name, exact: true });
      await expect(radio).toBeVisible();
      await expect(radio).toContainText(description);
      await expect(radio.locator('[data-appearance-swatch]')).toBeVisible();
      const rowBox = await radio.boundingBox();
      expect(rowBox?.height ?? 0).toBeGreaterThanOrEqual(60);
      expect((rowBox?.x ?? 0) + (rowBox?.width ?? 9999)).toBeLessThanOrEqual(viewport.width + 1);
    }
    if (viewport.width >= 600) {
      const lightRow = appearanceGroup.getByRole('radio', { name: 'Light', exact: true });
      await lightRow.focus();
      await page.keyboard.press('ArrowDown');
      await expect(
        appearanceGroup.getByRole('radio', { name: 'Dark', exact: true }),
      ).toHaveAttribute('aria-checked', 'true');
      await expect(appearanceGroup.getByRole('radio', { name: 'Dark', exact: true })).toBeFocused();
      await page.keyboard.press('ArrowUp');
      await expect(lightRow).toHaveAttribute('aria-checked', 'true');
    }

    // The ring never overlaps the "Theme" legend.
    const legend = await page.locator('fieldset legend').boundingBox();
    expect(legend === null || tile === null || legend.y + legend.height <= tile.y - 2).toBe(true);

    // Let the step-enter animation settle before measuring tile boxes.
    await page.waitForTimeout(500);
    // Selecting a theme uses the Inner Seal: the box geometry of all 7 tiles is unchanged
    // (max delta 0px) and the 22px check seal sits inside the preview's top-right corner.
    const measureTiles = () =>
      page.getByRole('button', { name: /^Select .+ theme$/ }).evaluateAll((nodes) =>
        nodes.map((node) => {
          const box = node.getBoundingClientRect();
          const grid = node.parentElement?.parentElement?.getBoundingClientRect();
          return {
            name: node.getAttribute('aria-label'),
            x: box.x - (grid?.x ?? 0),
            y: box.y - (grid?.y ?? 0),
            width: box.width,
            height: box.height,
          };
        }),
      );
    const tileBoxesBefore = await measureTiles();
    await chooseTheme(page, viewport.theme, viewport.dark);
    const tileBoxesAfter = await measureTiles();
    for (let index = 0; index < tileBoxesBefore.length; index += 1) {
      const before = tileBoxesBefore[index]!;
      const after = tileBoxesAfter[index]!;
      expect(Math.abs(after.x - before.x), `${before.name} x delta`).toBeLessThanOrEqual(0.01);
      expect(Math.abs(after.y - before.y), `${before.name} y delta`).toBeLessThanOrEqual(0.01);
      expect(
        Math.abs(after.width - before.width),
        `${before.name} width delta`,
      ).toBeLessThanOrEqual(0.01);
      expect(
        Math.abs(after.height - before.height),
        `${before.name} height delta (${before.height} -> ${after.height})`,
      ).toBeLessThanOrEqual(0.01);
    }
    const seal = await page.evaluate(() => {
      const check = document.querySelector('[data-selected-check]');
      const tileNode = check?.closest('button');
      const preview = tileNode?.querySelector('[data-theme-preview]');
      if (!check || !tileNode || !preview) return null;
      const checkBox = check.getBoundingClientRect();
      const tileBox = tileNode.getBoundingClientRect();
      const previewBox = preview.getBoundingClientRect();
      const style = getComputedStyle(tileNode);
      return {
        width: checkBox.width,
        height: checkBox.height,
        insidePreview:
          checkBox.left >= previewBox.left &&
          checkBox.right <= previewBox.right &&
          checkBox.top >= previewBox.top &&
          checkBox.bottom <= previewBox.bottom,
        insideTile:
          checkBox.left >= tileBox.left &&
          checkBox.right <= tileBox.right &&
          checkBox.top >= tileBox.top &&
          checkBox.bottom <= tileBox.bottom,
        boxShadow: style.boxShadow,
        outlineStyle: style.outlineStyle,
      };
    });
    expect(seal).not.toBeNull();
    expect(seal!.width).toBeGreaterThanOrEqual(20);
    expect(seal!.width).toBeLessThanOrEqual(24);
    expect(seal!.height).toBeGreaterThanOrEqual(20);
    expect(seal!.height).toBeLessThanOrEqual(24);
    expect(seal!.insidePreview).toBe(true);
    expect(seal!.insideTile).toBe(true);
    expect(seal!.boxShadow).toContain('inset');
    expect(seal!.outlineStyle).not.toBe('solid');
    // Owner fix: the preview artwork and the theme title share the exact inline-start edge
    // (no title padding and no letterboxed SVG) on every tile, selected and unselected.
    const alignment = await page.evaluate(() =>
      [...document.querySelectorAll('button[aria-label^="Select "]')].map((button) => {
        const preview = button.querySelector('[data-theme-preview]');
        const title = button.querySelector('[data-theme-name]');
        if (!preview || !title) return { name: button.getAttribute('aria-label'), delta: 99 };
        const previewBox = preview.getBoundingClientRect();
        const titleBox = title.getBoundingClientRect();
        return {
          name: button.getAttribute('aria-label'),
          delta: Math.abs(previewBox.left - titleBox.left),
        };
      }),
    );
    expect(alignment).toHaveLength(7);
    for (const item of alignment) {
      expect(item.delta, `${item.name} preview/title left alignment`).toBeLessThanOrEqual(0.5);
    }
    await expectNoOverflow(page, `${viewport.name} appearance`);
    await shot(page, `${viewport.name}-2-appearance`);

    await clickContinue(page);
    await expect(page.getByRole('heading', { level: 1, name: 'How do you read?' })).toBeVisible();
    await expect(page.getByRole('radio', { name: /Paged · right to left/ })).toBeVisible();
    // The default is Auto, the same value the Ready summary reports.
    await expect(page.getByRole('radio', { name: /^Auto/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.locator('[data-reading-diagram]')).toHaveCount(3);
    await expect(page.getByRole('switch', { name: 'Keep screen awake' })).toBeVisible();
    const modeCards = await page
      .locator('[role="radiogroup"] label')
      .evaluateAll((labels) => labels.map((label) => label.getBoundingClientRect().height));
    // No card wraps its title to a third line at any width.
    for (const height of modeCards) expect(height).toBeLessThan(130);
    await expect(page.getByRole('combobox', { name: 'Page fit' })).toBeVisible();
    await expectNoOverflow(page, `${viewport.name} reading`);
    await shot(page, `${viewport.name}-3-reading`);

    await clickContinue(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Languages' })).toBeVisible();
    // Flat step: no card and no second "Language and content" heading (book Option A).
    await expect(page.getByRole('heading', { level: 2 })).toHaveCount(0);
    await expect(page.locator('[data-onboarding-step-label]')).toHaveText(
      'Step 4 of 6 · Languages',
    );
    await expect(page.getByRole('radio', { name: /All languages/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.getByRole('radio', { name: /Only these languages/ }).click();
    const languageInput = page.getByRole('combobox', { name: 'Add a language' });
    await languageInput.click();
    await languageInput.fill('Jap');
    const japanese = page.getByRole('option', { name: /Japanese/ });
    await expect(japanese).toBeVisible();
    await expect(japanese).toContainText('日本語 Japanese');
    await expect(page.getByText(/Matches for “Jap” · \d+ of \d+/)).toBeVisible();
    const popup = await japanese.boundingBox();
    expect(popup).not.toBeNull();
    if (popup !== null) {
      expect(popup.x).toBeGreaterThanOrEqual(0);
      expect(popup.x + popup.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(popup.y).toBeGreaterThanOrEqual(0);
      expect(popup.y + popup.height).toBeLessThanOrEqual(viewport.height + 1);
    }
    await expectNoOverflow(page, `${viewport.name} languages combobox`);
    await shot(page, `${viewport.name}-4-languages-combobox`);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Remove English' }).click();
    await expect(page.getByRole('alert')).toContainText(
      'Choose at least one language, or pick All languages.',
    );
    await expect(languageInput).toHaveAttribute('aria-invalid', 'true');
    await expectNoOverflow(page, `${viewport.name} languages validation`);
    await shot(page, `${viewport.name}-4b-languages-validation`);
    await page.getByRole('radio', { name: /All languages/ }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);

    await clickContinue(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Sources' })).toBeVisible();
    await expect(page.getByText('MangaDex').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add a community source…' })).toHaveCount(0);
    await expectNoOverflow(page, `${viewport.name} sources`);
    await shot(page, `${viewport.name}-5-sources-web`);

    await clickContinue(page);
    await expect(page.getByRole('heading', { level: 1, name: "You're all set" })).toBeVisible();
    await expect(page.locator('[data-slot="theme-pet"][data-scene="ready"]')).toBeVisible();
    await expectPetContained(page, 'ready');
    await expect(page.locator('[data-tap-zones]')).toBeVisible();
    // A phone-shaped, non-interactive diagram: no button-like boxes.
    await expect(page.locator('[data-tap-zone-diagram]')).toBeVisible();
    await expect(page.locator('[data-tap-zone-diagram] button')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Edit Theme' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open Library' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Go to Discover' })).toBeVisible();
    if (viewport.width >= 834) {
      const zones = await page.locator('[data-tap-zones]').boundingBox();
      const footerBar = await page.locator('[data-onboarding-footer]').boundingBox();
      expect(zones!.y + zones!.height).toBeLessThan(footerBar!.y);
    }
    // Nothing in the step is hidden under the floating action bar at the end of the scroll.
    const bottomCheck = await page.evaluate(() => {
      const scroller = document.querySelector('[data-onboarding-scroller]');
      if (scroller instanceof HTMLElement) scroller.scrollTop = scroller.scrollHeight;
      const content = document.querySelector('[data-onboarding-step-content]');
      const bar = document.querySelector('[data-onboarding-footer]');
      const contentBox = content?.getBoundingClientRect();
      const barBox = bar?.getBoundingClientRect();
      return {
        contentBottom: contentBox?.bottom ?? 0,
        barTop: barBox?.top ?? 0,
        footerBottom: barBox?.bottom ?? 0,
        viewportHeight: window.innerHeight,
      };
    });
    expect(bottomCheck.contentBottom).toBeLessThanOrEqual(bottomCheck.barTop + 1);
    expect(bottomCheck.footerBottom).toBeLessThanOrEqual(bottomCheck.viewportHeight + 1);
    await expect(
      page.locator('[data-onboarding-footer]').getByRole('button', { name: 'Back' }),
    ).toBeVisible();
    await expect(
      page.locator('[data-onboarding-footer]').getByRole('button', { name: 'Open Library' }),
    ).toBeVisible();
    await expect(
      page.locator('[data-onboarding-footer]').getByRole('button', { name: /skip/i }),
    ).toHaveCount(0);
    await expectNoOverflow(page, `${viewport.name} ready`);
    await shot(page, `${viewport.name}-6-ready`);

    await page.getByRole('button', { name: 'Open Library' }).click();
    await expect(page).toHaveURL(/\/library$/, { timeout: 20_000 });
    await expect(page.locator('[data-onboarding-fallback]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('Given every manga theme in light and dark on desktop, When Appearance re-themes live, Then the pet, tokens and tiles fit without overflow', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = collectErrors(page);
  await signInOnLanding(page);
  await openOnboarding(page);
  await clickContinue(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Make it yours' })).toBeVisible();

  for (const theme of THEMES) {
    for (const dark of [false, true]) {
      await chooseTheme(page, theme, dark);
      await expectNoOverflow(page, `${theme.name} ${dark ? 'dark' : 'light'}`);
      if (
        (theme.id === 'hanko-pop' && !dark) ||
        (theme.id === 'mecha-draft' && dark) ||
        (theme.id === 'neon-yatai' && dark)
      ) {
        await shot(page, `matrix-1440-appearance-${theme.id}-${dark ? 'dark' : 'light'}`);
      }
    }
  }
  expect(errors).toEqual([]);
});

// Opt-in screenshot matrix (scratch evidence only): 390 / 834 / 1440 × 7 themes × light/dark
// of the Appearance step with the Step-local masthead, radio rows and Inner Seal tiles.
test('Given ONBOARDING_SHOT_DIR, When every theme is applied at 390, 834 and 1440, Then capture the full evidence matrix', async ({
  page,
}) => {
  test.skip(SHOT_DIR === undefined, 'screenshot evidence runs only with ONBOARDING_SHOT_DIR set');
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await signInOnLanding(page);
  await openOnboarding(page);
  await clickContinue(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Make it yours' })).toBeVisible();
  for (const width of [390, 834, 1440] as const) {
    await page.setViewportSize({
      width,
      height: width === 390 ? 844 : width === 834 ? 1112 : 900,
    });
    await page.waitForTimeout(200);
    for (const theme of THEMES) {
      for (const dark of [false, true]) {
        await chooseTheme(page, theme, dark);
        await expectNoOverflow(page, `${width} ${theme.id} ${dark ? 'dark' : 'light'}`);
        await page.evaluate(() => {
          const scroller = document.querySelector('[data-onboarding-scroller]');
          if (scroller instanceof HTMLElement) scroller.scrollTop = 0;
        });
        await page.waitForTimeout(250);
        await page.screenshot({
          path: join(
            SHOT_DIR!,
            `matrix-${width}-appearance-${theme.id}-${dark ? 'dark' : 'light'}.png`,
          ),
          fullPage: false,
        });
      }
    }
  }
  expect(errors).toEqual([]);
});
