import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

import { openOnboarding, reloadDurable, signInOnLanding, test } from './helpers.js';

/**
 * Status styles and animation concepts (Settings → Theme → Status pages) on the production
 * build: three illustration styles (Sumi & the Theme Pets, Broken Koma, Hanko-kun Seal) and three
 * animation concepts (Peek & Blink, Panel Slide, Stamp Impact). The style governs the error pages
 * (404, 500, crash, expired invite); empty states and onboarding always keep the theme pet.
 * Screenshots land in STATUS_SHOT_DIR when set (scratch in worker runs); nothing is committed.
 */
test.describe.configure({ timeout: 600_000 });

const SHOT_DIR = process.env.STATUS_SHOT_DIR;
if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true });

async function shot(page: Page, name: string) {
  if (SHOT_DIR) await page.screenshot({ path: join(SHOT_DIR, `${name}.png`) });
}

const STYLES = [
  { id: 'theme-pets', name: 'Sumi & the Theme Pets' },
  { id: 'broken-koma', name: 'Broken Koma' },
  { id: 'hanko-kun', name: 'Hanko-kun Seal' },
] as const;
const ANIMATIONS = [
  { id: 'peek-blink', name: 'Peek & Blink', hook: '.il-fig', keyframes: 'pet-bob' },
  { id: 'panel-slide', name: 'Panel Slide', hook: '.il-panel', keyframes: 'pet-drop-in' },
  { id: 'stamp-impact', name: 'Stamp Impact', hook: '.il-stamp', keyframes: 'pet-stamp' },
] as const;
const THEMES = [
  { id: 'hanko-pop', name: 'Hanko Pop', pet: 'pon' },
  { id: 'sumi-tone', name: 'Sumi & Tone', pet: 'sumi' },
  { id: 'sumi-glass', name: 'Sumi Glass', pet: 'kiri' },
  { id: 'gekiga', name: 'Gekiga', pet: 'onimaru' },
  { id: 'shojo-bloom', name: 'Shōjo Bloom', pet: 'momo' },
  { id: 'neon-yatai', name: 'Neon Yatai', pet: 'kon' },
  { id: 'mecha-draft', name: 'Mecha Draft', pet: 'kiko' },
] as const;
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 834, height: 1112 },
  { width: 1440, height: 900 },
] as const;

/** Console and page errors, minus the failures these tests inject on purpose (404 documents, the thrown route chunk) and the known hydration warning. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  const expected = (text: string) =>
    text.includes('#418') || text.includes('INTERNAL_SECRET') || text.includes('status of 404');
  page.on('pageerror', (error) => {
    if (!expected(error.message)) errors.push(error.message);
  });
  page.on('console', (message) => {
    if (message.type() === 'error' && !expected(message.text())) errors.push(message.text());
  });
  return errors;
}

async function expectNoOverflow(page: Page, where: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `${where} overflows by ${overflow}px`).toBeLessThanOrEqual(1);
}

/** The pickers are disabled while a save is in flight, so retry the click until it lands. */
async function choose(page: Page, name: string) {
  const radio = page.getByRole('radio', { name: new RegExp(`^${name}`) });
  await expect(async () => {
    await radio.click({ timeout: 3_000 });
    await expect(radio).toBeChecked({ timeout: 1_500 });
  }).toPass({ timeout: 20_000 });
}

/**
 * The art stays clipped to its box and above the copy: no burst line, panel or seal escapes the
 * SVG (finite entrance animations are settled first, so a transient stamp scale is not measured).
 */
async function expectArtContained(page: Page, where: string) {
  const geometry = await page.evaluate(() => {
    const art = document.querySelector('[data-slot="status-page-art"]');
    const svg = art?.querySelector('svg[data-slot="theme-pet"]');
    const copy = document.querySelector('[data-slot="status-page-copy"]');
    if (
      !(art instanceof HTMLElement) ||
      !(svg instanceof SVGSVGElement) ||
      !(copy instanceof HTMLElement)
    ) {
      return null;
    }
    for (const animation of document.getAnimations()) {
      const effect = animation.effect;
      const target = effect instanceof KeyframeEffect ? effect.target : null;
      if (target === null || !svg.contains(target)) continue;
      if (effect.getTiming().iterations !== Infinity && animation.playState === 'running') {
        animation.finish();
      }
    }
    const svgBox = svg.getBoundingClientRect();
    const artBox = art.getBoundingClientRect();
    const heading = copy.querySelector('h1, h2')?.getBoundingClientRect() ?? null;
    const eyebrow = copy
      .querySelector('[data-slot="status-page-eyebrow"]')
      ?.getBoundingClientRect();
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
      svgInsideArt: svgBox.left >= artBox.left - 1 && svgBox.right <= artBox.right + 1,
      sideBySide:
        svgBox.right <= (heading?.left ?? Infinity) + 1 ||
        svgBox.bottom <= (eyebrow?.top ?? heading?.top ?? Infinity) + 0.5,
      outside,
    };
  });
  expect(geometry, `${where}: status art is present`).not.toBeNull();
  if (geometry === null) return;
  expect(geometry.overflow, `${where} art clipping`).toBe('hidden');
  expect(geometry.svgInsideArt, `${where} art inside its column`).toBe(true);
  // Broken Koma sits left of the copy from 840px; every other layout stacks art over copy.
  expect(geometry.sideBySide, `${where} art clear of the copy`).toBe(true);
  expect(geometry.outside, `${where} artwork escaped its art box`).toEqual([]);
}

async function expectStatusArt(page: Page, style: string, animation: string, scene: string) {
  const art = page.locator('svg[data-slot="theme-pet"]').first();
  await expect(art).toBeVisible({ timeout: 30_000 });
  await expect(art).toHaveAttribute('data-art', style);
  await expect(art).toHaveAttribute('data-anim', animation);
  await expect(art).toHaveAttribute('data-scene', scene);
  await expect(page.locator('html')).toHaveAttribute('data-status-style', style);
  await expect(page.locator('html')).toHaveAttribute('data-status-animation', animation);
  await expect(page.locator('[data-slot="status-page"]').first()).toHaveAttribute(
    'data-art-style',
    style,
  );
}

async function routeFailures(page: Page) {
  // The diagnostics route chunk throws, exercising the in-shell 500 status page.
  await page.route(/\/assets\/advanced\.diagnostics[^/]*\.js/, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: 'throw new Error("INTERNAL_SECRET");' }),
  );
}

for (const viewport of VIEWPORTS) {
  test(`Given Settings → Theme at ${viewport.width}px, When each style and animation is chosen, Then the preview, 404 and 500 follow, motion matches the concept and the choice persists`, async ({
    page,
    noServiceWorkerOnboarding,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const errors = collectErrors(page);
    await routeFailures(page);
    await page.goto('/theme');
    await expect(page.getByRole('heading', { level: 1, name: 'Theme' })).toBeVisible({
      timeout: 30_000,
    });

    const styles = page.getByRole('radiogroup', { name: 'Illustration style' });
    const animations = page.getByRole('radiogroup', { name: 'Animation' });
    await styles.scrollIntoViewIfNeeded();
    await expect(styles.getByRole('radio')).toHaveCount(3);
    await expect(animations.getByRole('radio')).toHaveCount(3);
    // Defaults: Sumi & the Theme Pets and Peek & Blink, on the root before anything is chosen.
    await expect(styles.getByRole('radio', { name: /^Sumi & the Theme Pets/ })).toBeChecked();
    await expect(animations.getByRole('radio', { name: /^Peek & Blink/ })).toBeChecked();
    await expect(page.locator('html')).toHaveAttribute('data-status-style', 'theme-pets');
    await expect(page.locator('html')).toHaveAttribute('data-status-animation', 'peek-blink');

    // 44px targets and no overflow on the picker.
    for (const radio of await page.locator('[role="radiogroup"] label').all()) {
      const box = await radio.boundingBox();
      if (box !== null) expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
    }
    await expect(page.getByRole('button', { name: 'Replay animation' })).toBeVisible();
    const replay = await page.getByRole('button', { name: 'Replay animation' }).boundingBox();
    expect(Math.round(replay?.height ?? 0)).toBeGreaterThanOrEqual(44);
    await expectNoOverflow(page, `picker ${viewport.width}`);

    for (const style of STYLES) {
      await choose(page, style.name);
      await expect(page.locator('html')).toHaveAttribute('data-status-style', style.id);
      const preview = page.locator('[data-slot="status-style-preview"] svg[data-slot="theme-pet"]');
      await expect(preview).toHaveAttribute('data-art', style.id);
      await expect(preview).toHaveAttribute('role', 'img');

      for (const animation of ANIMATIONS) {
        await choose(page, animation.name);
        await expect(page.locator('html')).toHaveAttribute('data-status-animation', animation.id);
        await expect(preview).toHaveAttribute('data-anim', animation.id);
        // The concept drives its own role hook, transform/opacity only: the keyframes it names
        // contain no layout property.
        const motion = await preview.evaluate(
          (svg, { hook, keyframes }) => {
            const node = svg.querySelector(hook);
            if (node === null) return null;
            const names = getComputedStyle(node)
              .animationName.split(',')
              .map((n) => n.trim());
            const used = names.filter((name) => name === keyframes);
            const properties = new Set<string>();
            for (const sheet of Array.from(document.styleSheets)) {
              let rules: CSSRuleList;
              try {
                rules = sheet.cssRules;
              } catch {
                continue;
              }
              for (const rule of Array.from(rules)) {
                if (rule instanceof CSSKeyframesRule && rule.name === keyframes) {
                  for (const frame of Array.from(rule.cssRules)) {
                    if (frame instanceof CSSKeyframeRule) {
                      for (const property of Array.from(frame.style)) properties.add(property);
                    }
                  }
                }
              }
            }
            return { used: used.length, properties: [...properties] };
          },
          { hook: animation.hook, keyframes: animation.keyframes },
        );
        expect(motion, `${style.id}/${animation.id} role hook ${animation.hook}`).not.toBeNull();
        expect(motion?.used, `${style.id}/${animation.id} runs ${animation.keyframes}`).toBe(1);
        for (const property of motion?.properties ?? []) {
          expect(['transform', 'opacity']).toContain(property);
        }
      }
      // Back to the default concept for a stable per-style shot.
      await choose(page, 'Peek & Blink');
      await shot(page, `settings-${style.id}-${viewport.width}`);
      await expectNoOverflow(page, `picker ${style.id} ${viewport.width}`);
    }

    // Commit Hanko-kun Seal + Stamp Impact, then the 404 and 500 follow.
    await choose(page, 'Hanko-kun Seal');
    await choose(page, 'Stamp Impact');
    await page.goto('/this/does/not/exist');
    await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })).toBeVisible({
      timeout: 30_000,
    });
    await expectStatusArt(page, 'hanko-kun', 'stamp-impact', 'notfound');
    await expect(page.locator('svg[data-slot="theme-pet"]').first()).toHaveAccessibleName(
      'Hanko-kun stamped 404, looking around',
    );
    await expect(page.locator('[data-slot="status-page-texture"]')).toHaveCount(1);
    await expectArtContained(page, `404 hanko ${viewport.width}`);
    await expectNoOverflow(page, `404 hanko ${viewport.width}`);
    await shot(page, `404-hanko-stamp-${viewport.width}`);

    await page.goto('/advanced/diagnostics');
    await expect(page.getByRole('heading', { name: 'Something went wrong', level: 1 })).toBeVisible(
      { timeout: 30_000 },
    );
    await expectStatusArt(page, 'hanko-kun', 'stamp-impact', 'error');
    await expect(page.locator('body')).not.toContainText('INTERNAL_SECRET');
    await expectArtContained(page, `500 hanko ${viewport.width}`);
    await shot(page, `500-hanko-stamp-${viewport.width}`);

    // Reload persistence: the choice survives a full document load (durable write first).
    await page.goto('/theme');
    await choose(page, 'Broken Koma');
    await choose(page, 'Panel Slide');
    await reloadDurable(page);
    await expect(
      page
        .getByRole('radiogroup', { name: 'Illustration style' })
        .getByRole('radio', { name: /^Broken Koma/ }),
    ).toBeChecked({ timeout: 30_000 });
    await expect(
      page
        .getByRole('radiogroup', { name: 'Animation' })
        .getByRole('radio', { name: /^Panel Slide/ }),
    ).toBeChecked();
    await page.goto('/this/does/not/exist');
    await expectStatusArt(page, 'broken-koma', 'panel-slide', 'notfound');
    await expect(page.locator('svg[data-slot="theme-pet"]').first()).toHaveAccessibleName(
      'A manga page with one panel missing, marked 404',
    );
    await expectArtContained(page, `404 koma ${viewport.width}`);
    await shot(page, `404-koma-slide-${viewport.width}`);

    // Empty states keep the theme pet whatever the style: layout and art unchanged.
    await page.goto('/library');
    await expect(page.getByRole('heading', { name: 'Your shelf is empty' })).toBeVisible({
      timeout: 30_000,
    });
    const empty = page.locator('svg[data-slot="theme-pet"]').first();
    await expect(empty).toHaveAttribute('data-art', 'theme-pets');
    await expect(empty).toHaveAttribute('data-scene', 'empty');
    await expect(empty).toHaveAttribute('data-pet', /^(pon|sumi|kiri|onimaru|momo|kon|kiko)$/);
    await expect(page.locator('[data-slot="status-page"]').first()).toHaveAttribute(
      'data-art-style',
      'theme-pets',
    );
    await expectNoOverflow(page, `empty ${viewport.width}`);
    await shot(page, `empty-pet-with-koma-${viewport.width}`);

    expect(errors).toEqual([]);
  });
}

test('Given reduced motion, Then every style and concept is static yet the page still reads in full', async ({
  page,
  noServiceWorkerOnboarding,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/theme');
  await expect(page.getByRole('heading', { level: 1, name: 'Theme' })).toBeVisible({
    timeout: 30_000,
  });
  for (const style of STYLES) {
    await choose(page, style.name);
    for (const animation of ANIMATIONS) {
      await choose(page, animation.name);
      const names = await page
        .locator('[data-slot="status-style-preview"] svg[data-slot="theme-pet"]')
        .evaluate((svg) =>
          Array.from(
            svg.querySelectorAll(
              '.il-fig, .il-eye, .il-balloon, .il-drop, .il-panel, .il-stamp, .il-lines',
            ),
          ).map((node) => getComputedStyle(node).animationName),
        );
      expect(names.length).toBeGreaterThan(0);
      expect(new Set(names), `${style.id}/${animation.id} reduced motion`).toEqual(
        new Set(['none']),
      );
    }
  }
  await page.goto('/this/does/not/exist');
  await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.locator('svg[data-slot="theme-pet"]').first()).toBeVisible();
});

test('Given the in-app Static motion setting, Then the chosen concept does not run', async ({
  page,
  noServiceWorkerOnboarding,
}) => {
  await page.goto('/theme');
  await expect(page.getByRole('heading', { level: 1, name: 'Theme' })).toBeVisible({
    timeout: 30_000,
  });
  await choose(page, 'Broken Koma');
  await choose(page, 'Panel Slide');
  await page.evaluate(() => {
    document.documentElement.dataset.motion = 'reduce';
  });
  const names = await page
    .locator('[data-slot="status-style-preview"] svg[data-slot="theme-pet"]')
    .evaluate((svg) =>
      Array.from(svg.querySelectorAll('.il-panel, .il-eye, .il-balloon, .il-stamp')).map(
        (node) => getComputedStyle(node).animationName,
      ),
    );
  expect(new Set(names)).toEqual(new Set(['none']));
});

test('Given an alternate style, Then onboarding Welcome keeps the theme pet', async ({ page }) => {
  await signInOnLanding(page);
  await openOnboarding(page);
  await page.evaluate(() => {
    document.documentElement.dataset.statusStyle = 'hanko-kun';
    document.documentElement.dataset.statusAnimation = 'stamp-impact';
  });
  const welcome = page.locator('[data-slot="theme-pet"][data-scene="welcome"]');
  await expect(welcome).toBeVisible();
  await expect(welcome).toHaveAttribute('data-art', 'theme-pets');
  await expect(welcome).toHaveAttribute('data-pet', /^(pon|sumi|kiri|onimaru|momo|kon|kiko)$/);
});

test('Given a chosen style but a crash before the theme applies, Then the root crash page falls back to the defaults and still recovers', async ({
  page,
  noServiceWorkerOnboarding,
}) => {
  await page.goto('/theme');
  await expect(page.getByRole('heading', { level: 1, name: 'Theme' })).toBeVisible({
    timeout: 30_000,
  });
  await choose(page, 'Broken Koma');
  await choose(page, 'Panel Slide');
  await expect(page.locator('html')).toHaveAttribute('data-status-style', 'broken-koma');
  // A startup crash happens before the theme provider writes the root attributes, so the page
  // has no style to read: it renders the default art (the same fallback the pet uses) and the
  // app still recovers with a hard reload. The chosen style on a later crash is covered by the
  // RootErrorPage unit test, which reads the root attributes outside every provider.
  await page.evaluate(() => sessionStorage.setItem('__root-crash', '1'));
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (...args) => {
      if (sessionStorage.getItem('__root-crash') === '1') {
        throw new Error('INTERNAL_SECRET root crash');
      }
      return original(...args);
    };
  });
  await reloadDurable(page);
  const alert = page.locator('[role="alert"]').first();
  await expect(alert).toBeVisible({ timeout: 30_000 });
  const art = alert.locator('svg[data-slot="theme-pet"]');
  await expect(art).toHaveAttribute('data-scene', 'crash');
  await expect(art).toHaveAttribute('data-art', 'theme-pets');
  await expect(art).toHaveAttribute('data-anim', 'peek-blink');
  await expectArtContained(page, 'root crash default');
  await expectNoOverflow(page, 'root crash default');
  await page.evaluate(() => sessionStorage.setItem('__root-crash', '0'));
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('[data-app-shell]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('html')).toHaveAttribute('data-status-style', 'broken-koma');
});

for (const theme of THEMES) {
  for (const dark of [false, true]) {
    test(`Given ${theme.id} ${dark ? 'dark' : 'light'}, Then every style keeps its 404 and 500 art inside the box, without overflow, at every width`, async ({
      page,
      noServiceWorkerOnboarding,
    }) => {
      const errors = collectErrors(page);
      await routeFailures(page);
      await page.goto('/theme');
      await page.getByRole('button', { name: `Select ${theme.name} theme` }).click();
      if (dark)
        await page
          .getByRole('radiogroup', { name: 'Color mode' })
          .getByRole('radio', { name: 'Dark', exact: true })
          .click();
      await expect(page.locator('html')).toHaveAttribute('data-pet', theme.pet, {
        timeout: 30_000,
      });
      if (dark) await expect(page.locator('html')).toHaveClass(/\bdark\b/);
      else await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);

      for (const style of STYLES) {
        await page.goto('/theme');
        await choose(page, style.name);
        await expect(page.locator('html')).toHaveAttribute('data-status-style', style.id);
        for (const viewport of VIEWPORTS) {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          const where = `${theme.id}/${dark ? 'dark' : 'light'}/${style.id}/${viewport.width}`;

          await page.goto('/this/does/not/exist');
          await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })).toBeVisible(
            { timeout: 30_000 },
          );
          await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
          await expectStatusArt(page, style.id, 'peek-blink', 'notfound');
          if (style.id === 'theme-pets') {
            await expect(page.locator('svg[data-slot="theme-pet"]').first()).toHaveAttribute(
              'data-pet',
              theme.pet,
            );
          }
          await expectArtContained(page, `404 ${where}`);
          await expectNoOverflow(page, `404 ${where}`);
          if (style.id === 'hanko-kun') {
            // The primary badge keeps AA contrast for its small caps text.
            const ratio = await page.evaluate(() => {
              const badge = document.querySelector('[data-slot="status-page-eyebrow"]');
              if (!(badge instanceof HTMLElement)) return 0;
              const toRgb = (value: string) =>
                (/rgba?\(([^)]+)\)/.exec(value)?.[1] ?? '')
                  .split(/[,\s/]+/)
                  .filter(Boolean)
                  .slice(0, 3)
                  .map(Number);
              const lum = ([r = 0, g = 0, b = 0]: number[]) => {
                const channel = (v: number) => {
                  const s = v / 255;
                  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
                };
                return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
              };
              const style = getComputedStyle(badge);
              const a = lum(toRgb(style.color));
              const b = lum(toRgb(style.backgroundColor));
              return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
            });
            expect(ratio, `${where} eyebrow badge contrast`).toBeGreaterThanOrEqual(4.5);
          }
          if (viewport.width !== 834 || !dark) {
            await shot(
              page,
              `404-${theme.id}-${dark ? 'dark' : 'light'}-${style.id}-${viewport.width}`,
            );
          }

          await page.goto('/advanced/diagnostics');
          await expect(
            page.getByRole('heading', { name: 'Something went wrong', level: 1 }),
          ).toBeVisible({ timeout: 30_000 });
          await expectStatusArt(page, style.id, 'peek-blink', 'error');
          await expectArtContained(page, `500 ${where}`);
          await expectNoOverflow(page, `500 ${where}`);
        }
      }
      expect(errors).toEqual([]);
    });
  }
}
