import { expect, type Page, type TestInfo } from '@playwright/test';

import { test } from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

test.describe.configure({ timeout: 600_000 });

/**
 * Status pages (Sumi & the Theme Pets) on the production build: every theme light and dark
 * at 390 / 834 / 1440. Status pages (404, 500, expired invite) wear the active theme's pet;
 * empty states (empty library, no results) wear it decoratively. Each page has one h1, keeps
 * its pet inside the art box with both eyes and the face clear, never overflows, keeps 44px
 * targets, and uses semantic theme tokens.
 */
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

/** Undefined where the art fills its half of a wide page instead (DESIGN.md §6). */
function expectedPetWidth(viewportWidth: number, _size: 'page' | 'compact'): number | undefined {
  // Empty states and status pages share the 280/340 art sizes from the approved book.
  if (viewportWidth >= 1280) return undefined;
  if (viewportWidth >= 600) return 340;
  return 280;
}

async function expectPetInside(
  page: Page,
  petId: string,
  scene: string,
  expectedWidth: number | undefined,
): Promise<void> {
  const pet = page.locator('svg[data-slot="theme-pet"]').first();
  await expect(pet).toBeVisible({ timeout: 30_000 });
  await expect(pet).toHaveAttribute('data-pet', petId);
  await expect(pet).toHaveAttribute('data-scene', scene);
  const geometry = await pet.evaluate((svg) => {
    const box = svg.getBoundingClientRect();
    const eyes = Array.from(svg.querySelectorAll('.il-eye')).map((eye) => {
      const rect = eye.getBoundingClientRect();
      return rect.left >= box.left - 1 && rect.right <= box.right + 1 && rect.width > 0;
    });
    const fig = svg.querySelector('.il-fig')?.getBoundingClientRect();
    return {
      eyesInside: eyes.length > 0 && eyes.every(Boolean),
      figInside:
        fig !== undefined &&
        fig.left >= box.left - 1 &&
        fig.right <= box.right + 1 &&
        fig.top >= box.top - 12 &&
        fig.bottom <= box.bottom + 1,
      width: box.width,
      viewport: window.innerWidth,
      size: svg.getAttribute('data-size'),
    };
  });
  expect(geometry.eyesInside).toBe(true);
  expect(geometry.figInside).toBe(true);
  if (expectedWidth === undefined) {
    expect(geometry.width, `${scene} pet box width`).toBeGreaterThan(380);
  } else {
    expect(Math.round(geometry.width), `${scene} pet box width`).toBe(expectedWidth);
  }
  expect(geometry.width).toBeLessThanOrEqual(geometry.viewport);
  expect(geometry.size).not.toBeNull();
}

/**
 * The illustration is clipped to its art box and sits above the copy with the status-page gap, or
 * to its left where there is room (DESIGN.md §6):
 * no burst line escapes the SVG, no prop clips, and nothing overlaps the eyebrow or heading.
 */
async function expectArtContained(
  page: Page,
  where: string,
  place: 'beside' | 'above' = page.viewportSize()!.width >= 1280 ? 'beside' : 'above',
): Promise<void> {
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
    // Settle finite entrance animations (stamp/panel/balloon) so the art box measures the final
    // composition rather than a transient 1.7x stamp scale; looping peeks stay within their box.
    for (const animation of document.getAnimations()) {
      const effect = animation.effect;
      const target = effect instanceof KeyframeEffect ? effect.target : null;
      if (target === null || !svg.contains(target)) continue;
      if (effect.getTiming().iterations !== Infinity && animation.playState === 'running') {
        animation.finish();
      }
    }
    const artBox = art.getBoundingClientRect();
    const svgBox = svg.getBoundingClientRect();
    const copyBox = copy.getBoundingClientRect();
    const eyebrow = copy.querySelector('.type-eyebrow');
    const eyebrowBox = eyebrow?.getBoundingClientRect() ?? null;
    const heading = copy.querySelector('h1, h2');
    const headingBox = heading?.getBoundingClientRect() ?? null;
    const descendants = Array.from(
      svg.querySelectorAll('.il-lines line, .il-fig, .il-balloon, .il-panel, .il-stamp, .il-drop'),
    );
    const outside = descendants.flatMap((element) => {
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
      art: { left: artBox.left, right: artBox.right, top: artBox.top, bottom: artBox.bottom },
      svg: { left: svgBox.left, right: svgBox.right, top: svgBox.top, bottom: svgBox.bottom },
      copy: { top: copyBox.top, left: copyBox.left, right: copyBox.right, bottom: copyBox.bottom },
      eyebrow: eyebrowBox === null ? null : { top: eyebrowBox.top, bottom: eyebrowBox.bottom },
      heading: headingBox === null ? null : { top: headingBox.top, bottom: headingBox.bottom },
      outside,
      overflow: getComputedStyle(svg).overflow,
    };
  });
  expect(geometry, `${where}: status page art is present`).not.toBeNull();
  if (geometry === null) return;
  expect(geometry.overflow, `${where} art clipping`).toBe('hidden');
  expect(geometry.svg.left, `${where} art box left`).toBeGreaterThanOrEqual(geometry.art.left - 1);
  expect(geometry.svg.right, `${where} art box right`).toBeLessThanOrEqual(geometry.art.right + 1);
  expect(geometry.outside, `${where} artwork escaped its art box`).toEqual([]);
  if (place === 'beside') {
    expect(geometry.art.right, `${where} art beside copy`).toBeLessThanOrEqual(geometry.copy.left);
    return;
  }
  expect(geometry.art.bottom, `${where} art above copy`).toBeLessThanOrEqual(
    geometry.copy.top + 0.5,
  );
  if (geometry.eyebrow !== null) {
    expect(geometry.svg.bottom, `${where} art above eyebrow`).toBeLessThanOrEqual(
      geometry.eyebrow.top - 1,
    );
  }
  if (geometry.heading !== null) {
    expect(geometry.svg.bottom, `${where} art above heading`).toBeLessThanOrEqual(
      geometry.heading.top - 1,
    );
  }
}

/** Optional scratch screenshots for visual review (`E2E_SHOTS=1`); never part of assertions. */
async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  if (process.env.E2E_SHOTS !== '1') return;
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
}

async function expectNoOverflow(page: Page, where: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `${where} overflows by ${overflow}px`).toBeLessThanOrEqual(1);
}

/** The status page's primary and secondary actions are 44px targets at every width. */
async function expectActions44(page: Page, where: string, expectedCount = 2): Promise<void> {
  const actions = page.locator('[data-slot="status-page-actions"] > *');
  await expect(actions).toHaveCount(expectedCount);
  const sizes = await actions.evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = node.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    }),
  );
  for (const size of sizes) {
    expect(Math.round(size.height), `${where} action height`).toBeGreaterThanOrEqual(44);
  }
  if (page.viewportSize()!.width < 600) {
    const container = await page
      .locator('[data-slot="status-page-actions"]')
      .evaluate((node) => node.getBoundingClientRect().width);
    for (const size of sizes) {
      expect(size.width, `${where} stacked action width`).toBeGreaterThanOrEqual(container - 2);
    }
  }
}

function parseRgb(value: string): [number, number, number] | null {
  const match = /rgba?\(([^)]+)\)/.exec(value);
  if (match === null) return null;
  const parts = match[1]!
    .split(/[,\s/]+/)
    .filter(Boolean)
    .map(Number);
  if (parts.length < 3 || parts.slice(0, 3).some((part) => Number.isNaN(part))) return null;
  return [parts[0]!, parts[1]!, parts[2]!];
}

function luminance([r, g, b]: [number, number, number]): number {
  const channel = (value: number) => {
    const scaled = value / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: string, b: string): number {
  const left = parseRgb(a);
  const right = parseRgb(b);
  if (left === null || right === null) return 0;
  const l1 = luminance(left);
  const l2 = luminance(right);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** The h1 and its reason text must clear WCAG AA on the page canvas in every theme. */
async function expectTextContrast(page: Page, where: string): Promise<void> {
  const colors = await page.evaluate(() => {
    const heading = document.querySelector<HTMLElement>(
      '[data-slot="status-page-copy"] :is(h1, h2)',
    );
    const description =
      document.querySelector<HTMLElement>('[data-slot="status-page-copy"] p') ?? heading;
    const body = getComputedStyle(document.body);
    return {
      background: body.backgroundColor,
      heading: heading === null ? '' : getComputedStyle(heading).color,
      description: description === null ? '' : getComputedStyle(description).color,
    };
  });
  expect(
    contrast(colors.heading, colors.background),
    `${where} h1 contrast`,
  ).toBeGreaterThanOrEqual(4.5);
  expect(
    contrast(colors.description, colors.background),
    `${where} reason contrast`,
  ).toBeGreaterThanOrEqual(4.5);
}

async function applyTheme(
  page: Page,
  theme: (typeof THEMES)[number],
  dark: boolean,
): Promise<void> {
  // Theme settings live in the local database; pick them through the real theme page so the
  // choice persists across full document navigations.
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
  await page.waitForTimeout(150);
}

for (const theme of THEMES) {
  for (const dark of [false, true]) {
    test(`Given ${theme.id} ${dark ? 'dark' : 'light'}, Then 404, 500, empty, no-results and expired invite wear ${theme.pet} at every width`, async ({
      page,
      noServiceWorkerOnboarding,
    }, testInfo) => {
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => {
        if (!error.message.includes('#418')) pageErrors.push(error.message);
      });
      // The provider returns no search matches so the empty-search state renders.
      await routeMangaDex(page, 'search', (route) =>
        route.fulfill({
          status: 200,
          headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
          body: JSON.stringify({ result: 'ok', data: [], limit: 0, offset: 0, total: 0 }),
        }),
      );
      // The diagnostics route chunk throws, exercising the in-shell 500 status page.
      await page.route(/\/assets\/advanced\.diagnostics[^/]*\.js/, (route) =>
        route.fulfill({
          contentType: 'text/javascript',
          body: 'throw new Error("INTERNAL_SECRET");',
        }),
      );
      await applyTheme(page, theme, dark);

      for (const viewport of VIEWPORTS) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        const where = `${theme.id}/${dark ? 'dark' : 'light'}/${viewport.width}`;

        // 404 inside the shell.
        await page.goto('/this/does/not/exist');
        await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })).toBeVisible({
          timeout: 30_000,
        });
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
        await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
        await expectPetInside(
          page,
          theme.pet,
          'notfound',
          expectedPetWidth(viewport.width, 'page'),
        );
        await expectArtContained(page, `404 ${where}`);
        await expect(page.getByRole('searchbox', { name: 'Search your library' })).toBeVisible();
        await expectActions44(page, `404 ${where}`);
        await expectNoOverflow(page, `404 ${where}`);
        await expectTextContrast(page, `404 ${where}`);
        await capture(
          page,
          testInfo,
          `404-${theme.id}-${dark ? 'dark' : 'light'}-${viewport.width}`,
        );

        // 500 inside the shell: polite status, no alert, Retry and Back to library.
        await page.goto('/advanced/diagnostics');
        await expect(
          page.getByRole('heading', { name: 'Something went wrong', level: 1 }),
        ).toBeVisible({ timeout: 30_000 });
        await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
        await expectPetInside(page, theme.pet, 'error', expectedPetWidth(viewport.width, 'page'));
        await expectArtContained(page, `500 ${where}`);
        await expect(page.locator('output[data-slot="status-page-copy"]')).toHaveCount(1);
        await expect(page.locator('[role="alert"]')).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
        await expect(page.getByRole('link', { name: 'Back to library' })).toBeVisible();
        await expect(page.locator('body')).not.toContainText('INTERNAL_SECRET');
        await expectActions44(page, `500 ${where}`, 3);
        await expectNoOverflow(page, `500 ${where}`);
        await expectTextContrast(page, `500 ${where}`);
        await capture(
          page,
          testInfo,
          `500-${theme.id}-${dark ? 'dark' : 'light'}-${viewport.width}`,
        );

        // First-run empty library inside the shell (compact, decorative pet).
        await page.goto('/library');
        await expect(page.getByRole('heading', { name: 'Your shelf is empty' })).toBeVisible({
          timeout: 30_000,
        });
        await expectPetInside(
          page,
          theme.pet,
          'empty',
          expectedPetWidth(viewport.width, 'compact'),
        );
        await expectArtContained(page, `empty ${where}`);
        await expect(page.locator('svg[data-slot="theme-pet"]').first()).toHaveAttribute(
          'aria-hidden',
          'true',
        );
        await expect(page.getByRole('button', { name: 'Go to Discover' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Restore a backup' })).toBeVisible();
        await expectNoOverflow(page, `empty ${where}`);
        await expectTextContrast(page, `empty ${where}`);
        await capture(
          page,
          testInfo,
          `empty-${theme.id}-${dark ? 'dark' : 'light'}-${viewport.width}`,
        );

        // No search results: heading names the query, the pet is decorative and Clear search shows.
        await page.goto('/search');
        const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
        await expect(searchbox).toBeVisible({ timeout: 30_000 });
        const query = `glasswing acadmey ${viewport.width}`;
        await searchbox.fill(query);
        await expect(page.getByRole('heading', { name: `No matches for “${query}”` })).toBeVisible({
          timeout: 30_000,
        });
        await expectPetInside(
          page,
          theme.pet,
          'noresults',
          expectedPetWidth(viewport.width, 'compact'),
        );
        // The filters take the left of a wide search page, so its state has the room of a tablet.
        await expectArtContained(page, `no-results ${where}`, 'above');
        await expect(page.locator('svg[data-slot="theme-pet"]').first()).toHaveAttribute(
          'aria-hidden',
          'true',
        );
        // On a phone the search field has a clear button of the same name.
        await expect(
          page.locator('[data-slot="status-page"]').getByRole('button', { name: 'Clear search' }),
        ).toBeVisible();
        await expectNoOverflow(page, `no-results ${where}`);
        await expectTextContrast(page, `no-results ${where}`);
        await capture(
          page,
          testInfo,
          `no-results-${theme.id}-${dark ? 'dark' : 'light'}-${viewport.width}`,
        );
      }

      // Sign out to reach the public entry flow: the saved theme stays local, so the
      // chromeless expired-invite page wears the same pet light and dark at every width.
      await page.goto('/settings/app');
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      await expect(
        page.getByRole('heading', { level: 1, name: 'Your manga shelf, everywhere you read.' }),
      ).toBeVisible({
        timeout: 30_000,
      });
      for (const viewport of VIEWPORTS) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto('/?invite=expired');
        const where = `invite/${theme.id}/${dark ? 'dark' : 'light'}/${viewport.width}`;
        await expect(
          page.getByRole('heading', { name: 'This invite link has expired', level: 1 }),
        ).toBeVisible({ timeout: 30_000 });
        await expect(page.locator('[data-app-shell]')).toHaveCount(0);
        await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
        await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
        await expectPetInside(page, theme.pet, 'invite', expectedPetWidth(viewport.width, 'page'));
        await expectArtContained(page, where);
        await expect(page.locator('svg[data-slot="theme-pet"]').first()).toHaveAttribute(
          'role',
          'img',
        );
        await expect(page.locator('output[data-slot="status-page-copy"]')).toHaveCount(1);
        await expect(page.locator('[role="alert"]')).toHaveCount(0);
        await expectActions44(page, where);
        await expect(page.getByRole('link', { name: 'Email me a code' })).toHaveAttribute(
          'href',
          '/?signIn=true',
        );
        await expect(page.getByRole('link', { name: 'Use a different email' })).toHaveAttribute(
          'href',
          '/?signIn=true',
        );
        await expect(page.getByRole('link', { name: 'Continue without an account' })).toHaveCount(
          0,
        );
        await expectNoOverflow(page, where);
        await expectTextContrast(page, where);
        await capture(
          page,
          testInfo,
          `invite-${theme.id}-${dark ? 'dark' : 'light'}-${viewport.width}`,
        );
      }
      expect(pageErrors).toEqual([]);
    });
  }
}

test('Given the root throws, Then the chromeless crash alert is an alert with a dizzy pet and a hard-reload recovery', async ({
  page,
  quickOnboarding,
}) => {
  await expect(page.locator('html')).toHaveAttribute('data-pet');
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
  await page.reload();
  const alert = page.locator('[role="alert"]').first();
  await expect(alert).toBeVisible({ timeout: 30_000 });
  await expect(
    alert.getByRole('heading', { name: 'Something went wrong', level: 1 }),
  ).toBeVisible();
  await expect(alert.getByRole('heading', { level: 1 })).toBeFocused();
  await expect(alert.locator('svg[data-slot="theme-pet"]')).toHaveAttribute('data-scene', 'crash');
  // The theme applies before the crash (Hanko Pop default); a startup crash before any saved
  // non-default theme applies wears the default theme's pet, Pon, not Sumi.
  await expectPetInside(page, 'pon', 'crash', expectedPetWidth(page.viewportSize()!.width, 'page'));
  await expectArtContained(page, 'root crash');
  await expect(page.locator('[data-app-shell]')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('INTERNAL_SECRET');
  await expect(alert).toContainText('Technical details');
  await expectActions44(page, 'crash', 3);
  await expectNoOverflow(page, 'crash');

  await page.evaluate(() => sessionStorage.setItem('__root-crash', '0'));
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('[data-app-shell]')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
});

test('Given a 300px narrow phone, Then the status artwork scales inside the column without overflow', async ({
  page,
  noServiceWorkerOnboarding,
}) => {
  await page.setViewportSize({ width: 300, height: 800 });
  await page.goto('/this/does/not/exist');
  await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  const box = await page
    .locator('svg[data-slot="theme-pet"]')
    .first()
    .evaluate((svg) => {
      const rect = svg.getBoundingClientRect();
      const art = svg.closest('[data-slot="status-page-art"]')?.getBoundingClientRect();
      return {
        width: Math.round(rect.width),
        right: rect.right,
        artRight: art?.right ?? window.innerWidth,
        viewport: window.innerWidth,
      };
    });
  expect(box.width).toBeLessThanOrEqual(268);
  expect(box.width).toBeGreaterThanOrEqual(260);
  expect(box.right).toBeLessThanOrEqual(box.artRight + 1);
  expect(box.right).toBeLessThanOrEqual(box.viewport);
  await expectNoOverflow(page, 'narrow 404');
  await expectArtContained(page, 'narrow 404');
});

test('Given reduced motion, Then the pet is static and the page still reads in full', async ({
  page,
  noServiceWorkerOnboarding,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/this/does/not/exist');
  const figure = page.locator('svg[data-slot="theme-pet"] .il-fig').first();
  await expect(figure).toBeVisible({ timeout: 30_000 });
  const name = await figure.evaluate((node) => getComputedStyle(node).animationName);
  expect(name).toBe('none');
  await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })).toBeVisible();
});
