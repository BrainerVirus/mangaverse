import { writeFileSync } from 'node:fs';

import { expect, type Page, type Route, type TestInfo } from '@playwright/test';

import {
  artifactPath,
  dataHostMode,
  horizontalOverflow,
  shellGeometry,
  test,
  waitForSettledShell,
} from './challenge-helpers.js';
import {
  clickContinue,
  EDIT_SENT_QUIET_MS,
  finishOnboarding,
  MANGADEX_APP_MANGA_ID,
  reloadDurable,
  showReaderControls,
  signInOnLanding,
  TINY_JPEG,
  waitForPingQuiet,
} from './helpers.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

/**
 * #492 cross-engine smoke subset: this file is wired into the WebKit (iPhone 14
 * Pro) and Firefox projects in playwright.production.config.ts, and runs in the
 * Chromium desktop project too. It is deliberately small so every engine can
 * prove the first-run shell, the signed-out provider failure and the reader in
 * reasonable CI time, while the full challenge-*.spec.ts suite runs on Chromium.
 *
 * Firefox has no `isMobile` emulation in Playwright; the Firefox mobile project
 * only changes the viewport and touch flag, and this file never asserts a
 * mobile-only browser API (safe-area insets, standalone mode).
 */

test.describe.configure({ timeout: 180_000 });

const PROVIDER_403 = {
  'access-control-allow-origin': '*',
  'content-type': 'application/json',
};

/** Fail every provider request with a real 403, as a signed-out session sees it. */
async function failProviderSignedOut(page: Page, calls: { count: number }) {
  await routeMangaDex(page, 'all', async (route) => {
    calls.count += 1;
    await route.fulfill({
      status: 403,
      headers: PROVIDER_403,
      body: JSON.stringify({ result: 'error', errors: [{ status: 403 }] }),
    });
  });
  await routeMangaDexImages(page, 'covers', (route) =>
    route.fulfill({ status: 403, headers: PROVIDER_403, body: '{}' }),
  );
  await routeMangaDexImages(page, 'pages', (route) =>
    route.fulfill({ status: 403, headers: PROVIDER_403, body: '{}' }),
  );
}

const SUPABASE_HOST = 'supabase.e2e.test';
const GATEWAY_HOST = 'gateway.e2e.test';
const EMAIL = 'reader@example.test';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    headers: { ...CORS, 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** The minimal fake sync host for the app's own sign-in flow. */
async function fakeSupabase(page: Page): Promise<void> {
  await page.route(
    (url) => url.hostname === SUPABASE_HOST,
    (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      if (path === '/auth/v1/otp') return json(route, {});
      if (path === '/auth/v1/verify' || path === '/auth/v1/token') {
        return json(route, {
          access_token: 'e2e-access',
          refresh_token: 'e2e-refresh',
          expires_in: 3600,
          user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email: EMAIL },
        });
      }
      if (path === '/rest/v1/accounts') return json(route, [{ generation: 0 }]);
      if (path === '/rest/v1/rpc/push') {
        return json(route, { accepted: [], rejected: [], server_time: new Date().toISOString() });
      }
      if (path === '/rest/v1/rpc/pull') {
        return json(route, { cursor: 0, has_more: false, records: [], setting_fields: [] });
      }
      return json(route, { message: 'unexpected' }, 404);
    },
  );
}

/** Every gateway fetch answers a server error, so the signed-in row stays broken. */
async function failGateway(page: Page): Promise<void> {
  await page.route(
    (url) => url.hostname === GATEWAY_HOST,
    (route) => {
      // The provider fixture owns gateway `/fetch` calls (and counts them); this
      // stub only fails the gateway's own non-provider endpoints.
      if (new URL(route.request().url()).pathname === '/fetch') return route.fallback();
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: CORS });
      }
      return json(route, { error: 'gateway_failure' }, 503);
    },
  );
}

/**
 * Signs in through the landing form on whatever page is showing it. The signed-out
 * phase is the account gate now (owner decision 6d1280f9), so this runs after the
 * gate turned the deep link away and put the form on screen.
 */
async function signIn(page: Page): Promise<void> {
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: 20_000 });
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByRole('button', { name: 'Email me a code', exact: true }).click();
  await page.getByLabel('One-time code').fill('123456');
  const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  await expect(preview.getByRole('button', { name: 'Keep local only' })).toHaveCount(0);
  await preview.getByRole('button', { name: 'Upload library', exact: true }).click();
  await expect(preview).toBeHidden({ timeout: 20_000 });
}

/** Signs out from Settings; the gate immediately replaces the app with the landing. */
async function signOut(page: Page): Promise<void> {
  await page.goto('/settings');
  await page.getByRole('button', { name: /^App, / }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/[?&]signIn=true/, { timeout: 30_000 });
}

/**
 * Signs in on the landing and finishes setup. The account gate (owner decision
 * 6d1280f9) means a fresh web profile cannot reach setup before an invite is
 * accepted, so the walk starts at the landing form.
 */
async function walkOnboarding(page: Page): Promise<void> {
  await signInOnLanding(page);
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeVisible();
  await clickContinue(page);
  await expect(page.getByRole('heading', { name: 'Make it yours' })).toBeVisible();
  await clickContinue(page);
  await expect(page.getByRole('heading', { name: 'How do you read?' })).toBeVisible();
  await clickContinue(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Languages' })).toBeVisible();
  await clickContinue(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Shops' })).toBeVisible();
  await clickContinue(page);
  await expect(page.getByRole('heading', { name: "You're all set" })).toBeVisible();
  await page.getByRole('button', { name: 'Open Library' }).click();
  await expect(page).toHaveURL(/\/library$/, { timeout: 30_000 });
}

test('Given a fresh production profile, When onboarding finishes, Then the shell is stable at 390 and 320 and the library is empty', async ({
  page,
  stability,
}, testInfo) => {
  await walkOnboarding(page);
  const host = await waitForSettledShell(page);
  await expect(page.getByRole('heading', { name: 'Your shelf is empty' })).toBeVisible({
    timeout: 30_000,
  });
  if (!/mobile/.test(testInfo.project.name)) {
    await page.screenshot({ path: artifactPath(testInfo, 'library-desktop.png'), fullPage: true });
  }

  // The mobile shell at both phone widths: no sideways scroll, flush full-bleed bar.
  for (const width of [390, 320] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(450);
    const overflow = await horizontalOverflow(page);
    expect(overflow.documentOverflow, `document overflow at ${width}px`).toBeLessThanOrEqual(0);
    expect(overflow.mainOverflow, `main overflow at ${width}px`).toBeLessThanOrEqual(0);

    const geometry = await shellGeometry(page);
    // A 320/390 viewport always shows the mobile bar.
    expect(geometry, `bottom bar missing at ${width}px`).not.toBeNull();
    expect(geometry?.barLeft, `bar left at ${width}px`).toBe(0);
    expect(geometry?.barRight, `bar right at ${width}px`).toBe(geometry?.viewportWidth);
    expect(geometry?.barBottom, `bar bottom at ${width}px`).toBe(geometry?.viewportHeight);
    expect(geometry?.barBottomLeftRadius, `bar radius at ${width}px`).toBe('0px');
    expect(
      Math.abs((geometry?.mainPaddingBottom ?? 0) - (geometry?.barHeight ?? 0)),
      `content offset vs bar height at ${width}px`,
    ).toBeLessThanOrEqual(1);
    await page.screenshot({ path: artifactPath(testInfo, `library-${width}.png`), fullPage: true });
  }

  // Back to the widest phone for the idle watch.
  await page.setViewportSize({ width: 390, height: 844 });
  await stability.settle();
  const idle = await stability.watch(15_000);
  await testInfo.attach('stability', {
    body: JSON.stringify({ host, idle }, null, 2),
    contentType: 'application/json',
  });
  stability.expectClean('library after onboarding', idle);
  // Playwright's WebKit cannot open an OPFS sync access handle in a Worker
  // ("unknown transient reason"), so the app correctly falls back to sql.js
  // there; real iOS Safari 16.4+ takes the Worker path. Chromium/Firefox must
  // prove the Worker host.
  if (!testInfo.project.name.startsWith('webkit')) {
    expect(host, 'expected the Worker data host on this engine').toBe('owner');
  } else {
    expect(host, 'WebKit must be on the sql.js fallback or the Worker host').toBeNull();
  }
  // A second load must not replay setup or navigate on its own.
  await reloadDurable(page);
  await expect(page).toHaveURL(/\/library$/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Your shelf is empty' })).toBeVisible({
    timeout: 30_000,
  });
});

test.describe('iOS install guidance', () => {
  // The guidance kind is a user-agent fact, so this runs on every engine with an
  // iPhone UA, which lets WebKit/Chromium/Firefox be compared on the same flow.
  test.use({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  });

  test('Given the iOS user agent, When the library mounts, Then the install guidance appears after hydration, dismisses and stays dismissed', async ({
    page,
    stability,
  }, testInfo) => {
    await signInOnLanding(page);
    await page.goto('/library', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeVisible({
      timeout: 30_000,
    });
    // The seed library is empty here; finish setup with the first-step skip.
    await finishOnboarding(page);
    await expect(page).toHaveURL(/\/library$/, { timeout: 30_000 });

    const guidance = page.getByText('Add MangaVerse to your Home Screen');
    await expect(guidance).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: artifactPath(testInfo, 'ios-guidance.png') });

    // #490 geometry on every engine: a flush compact strip at 390 and 320, one
    // plain sentence and one action row (the pre-fix card was 226px at 390).
    const banner = page.locator('[data-alert]').filter({ hasText: 'Add MangaVerse' });
    await expect(banner).toContainText(
      "So your library and progress aren't deleted after 7 days without a visit.",
    );
    const geometry: Record<number, unknown> = {};
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(250);
      const box = await banner.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        const buttons = [...element.querySelectorAll('button')].map((button) =>
          button.getBoundingClientRect(),
        );
        return {
          height: Math.round(rect.height),
          left: rect.left,
          right: rect.right,
          viewport: window.innerWidth,
          radius: style.borderTopLeftRadius,
          bottomGap: Math.round(rect.bottom - Math.max(...buttons.map((b) => b.bottom))),
          oneActionRow: buttons.length === 2 && Math.abs(buttons[0].y - buttons[1].y) < 4,
        };
      });
      geometry[width] = box;
      await page.screenshot({ path: artifactPath(testInfo, `ios-guidance-${width}.png`) });
      expect(box.left, `strip left at ${width}`).toBe(0);
      expect(box.right, `strip right at ${width}`).toBe(box.viewport);
      expect(box.radius, `strip radius at ${width}`).toBe('0px');
      expect(box.height, `strip height at ${width}`).toBeLessThan(844 * 0.25);
      expect(box.bottomGap, `void under actions at ${width}`).toBeLessThanOrEqual(20);
      expect(box.oneActionRow, `one action row at ${width}`).toBe(true);
    }
    writeFileSync(
      artifactPath(testInfo, 'ios-guidance-geometry.json'),
      JSON.stringify(geometry, null, 2),
    );

    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(guidance).toHaveCount(0);
    await waitForPingQuiet(page);
    await reloadDurable(page);
    await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(guidance).toHaveCount(0, { timeout: 10_000 });

    await stability.settle();
    const idle = await stability.watch(15_000);
    stability.expectClean('dismissed guidance after reload', idle);
  });
});

test('Given the account gate, When a signed-out deep link is opened, Then only the landing paints; signed in, a provider 403 is one genuine failure with one Retry', async ({
  page,
  stability,
  quickOnboarding,
}, testInfo) => {
  const calls = { count: 0 };
  await failProviderSignedOut(page, calls);
  // The app is compiled with these fake hosts; answering them keeps the sweep offline.
  await fakeSupabase(page);
  await failGateway(page);

  // Signed out (session ended in Settings): the gate keeps Discover unreachable and
  // nothing reaches the provider. The landing opens its sign-in form, which is the
  // only surface a signed-out visitor gets.
  await signOut(page);
  const callsAfterSignOut = calls.count;
  await page.goto('/discover');
  await expect(page).toHaveURL(/[?&]signIn=true/);
  expect(new URL(page.url()).searchParams.get('redirect')).toBe('/discover');
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole('heading', { name: 'Discover' })).toHaveCount(0);
  await expect(page.getByTestId('provider-sign-in-prompt')).toHaveCount(0);
  await expect(page.locator('[data-app-shell]')).toHaveCount(0);
  expect(calls.count, 'no provider request while signed out').toBe(callsAfterSignOut);
  await page.screenshot({
    path: artifactPath(testInfo, 'discover-signed-out.png'),
    fullPage: true,
  });

  // Signed in, the gate hands the visitor back to the path they asked for, and the
  // same refusal fails every section: O3 shows ONE page-level failure with ONE
  // Retry that re-runs each failed section (no sign-in prompt swallows a real
  // outage any more, and no per-section rows repeat the same cause).
  await signIn(page);
  await expect(page).toHaveURL(/\/discover$/, { timeout: 40_000 });
  // The URL flips before Discover mounts its queries; on slower profiles the
  // first provider request lands after this line, so poll for it instead of
  // sampling once. The invariant is unchanged: no request ever arrives = red.
  await expect
    .poll(() => calls.count, {
      timeout: 40_000,
      message: 'signed-in Discover must reach the provider at least once',
    })
    .toBeGreaterThan(callsAfterSignOut);
  const pageError = page.getByTestId('discover-all-sections-error');
  await expect(pageError).toBeVisible({ timeout: 40_000 });
  await expect(pageError).toContainText('couldn’t load Discover');
  // The all-fail surface replaces the per-section rows: one panel, one Retry.
  await expect(page.getByTestId('discover-section-latest-error')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(1);
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);

  // The page Retry re-runs each failed section once per click (O3 retry-all).
  // Fan-out width is measured from the settled delta rather than assumed, and a
  // second click must fan out identically — never a queued burst or a loop.
  const settledDeltaSince = async (before: number): Promise<number> => {
    let settled = -1;
    await expect
      .poll(
        async () => {
          const first = calls.count;
          // MangaDex takes five requests a second and a phone asks for six sections, so the last
          // one leaves up to a second after the others: a shorter quiet window would miss it.
          await page.waitForTimeout(1_500);
          if (calls.count !== first) return -1;
          settled = first - before;
          return settled;
        },
        { timeout: 15_000, message: 'Retry requests must settle' },
      )
      .toBeGreaterThan(0);
    return settled;
  };

  const beforeRetry = calls.count;
  await pageError.getByRole('button', { name: 'Retry' }).click();
  await expect(pageError).toBeVisible({ timeout: 20_000 });
  const firstDelta = await settledDeltaSince(beforeRetry);

  const afterFirstRetry = calls.count;
  await pageError.getByRole('button', { name: 'Retry' }).click();
  await expect(pageError).toBeVisible({ timeout: 20_000 });
  const secondDelta = await settledDeltaSince(afterFirstRetry);
  expect(secondDelta, 'second Retry fans out exactly like the first').toBe(firstDelta);

  // And no failure loop keeps firing after the retries settle.
  await stability.settle(1_500);
  const afterRetry = await stability.watch(10_000);
  stability.expectClean('signed-in discover after Retry', afterRetry);
  expect(calls.count, 'no request burst after Retry settles').toBe(afterFirstRetry + secondDelta);
});

test('Given a fixture chapter, When read and turned on this engine, Then the reader stays stable and resumes its page', async ({
  page,
  stability,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  const chapter = page.getByRole('button', { name: /Chapter 1 · The Summoner/ });
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page).toHaveURL(/\/reader\/dev-md-ch-/, { timeout: 30_000 });
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
  await showReaderControls(page);

  // Page turn by keyboard and by a right-edge tap zone, once each. The mobile
  // chrome hides the desktop-only Next/Previous icon buttons by design (R8), so
  // the touch path is the tap zones the phone actually uses.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('2 / 37')).toBeVisible();
  await showReaderControls(page);
  const surface = page.getByTestId('reader-surface');
  const surfaceBox = await surface.boundingBox();
  expect(surfaceBox).not.toBeNull();
  await page.mouse.click(
    (surfaceBox?.x ?? 0) + (surfaceBox?.width ?? 0) * 0.85,
    (surfaceBox?.y ?? 0) + (surfaceBox?.height ?? 0) / 2,
  );
  await expect(page.getByText('3 / 37')).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByText('2 / 37')).toBeVisible();

  // Chrome hide/show must not navigate or refetch.
  await page.keyboard.press('h');
  await expect(page.getByRole('toolbar', { name: 'Reader controls' })).toHaveCount(0);
  await page.keyboard.press('h');
  await expect(page.getByRole('toolbar', { name: 'Reader controls' })).toBeVisible();

  // Mid-read resize: the surface keeps covering the viewport without sideways scroll.
  for (const width of [390, 320, 844] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(350);
    const overflow = await horizontalOverflow(page);
    expect(overflow.documentOverflow, `reader document overflow at ${width}px`).toBeLessThanOrEqual(
      0,
    );
    await expect(page.getByTestId('reader-surface')).toBeVisible();
  }
  await page.screenshot({ path: artifactPath(testInfo, 'reader-resized.png') });

  // Resume after a durable reload lands on the page the reader last showed.
  await waitForPingQuiet(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await reloadDurable(page);
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('2 / 37')).toBeVisible({ timeout: 30_000 });
  const pageImage = page.getByTestId('reader-surface').locator('img').first();
  await expect
    .poll(async () => pageImage.evaluate((img: HTMLImageElement) => img.naturalWidth > 0), {
      timeout: 20_000,
      message: 'the resumed page image must be decoded',
    })
    .toBe(true);

  await stability.settle(EDIT_SENT_QUIET_MS);
  const idle = await stability.watch(15_000);
  await testInfo.attach('reader-idle', {
    body: JSON.stringify(idle, null, 2),
    contentType: 'application/json',
  });
  stability.expectClean('reader idle after resume', idle);
  const host = await dataHostMode(page);
  if (!testInfo.project.name.startsWith('webkit')) {
    expect(host, 'expected the Worker data host for the reader cache').toBe('owner');
  } else {
    expect(host, 'WebKit reader host role').toBeNull();
  }
});

/**
 * Mobile paint continuity (frame evidence). A requestAnimationFrame sampler records, every frame,
 * each Discover/Search card's effective opacity (the product up its ancestor chain), its box,
 * whether its cover paints anything (a decoded image or an opaque placeholder) and whether the
 * cover pulses; in the reader, whether an opaque themed surface is under the page. The assertions
 * name what a person sees as flicker: an invisible card where the skeleton just was (the page
 * background shows through, black in dark themes), an opacity dip after a card settled, a resize,
 * a cover frame that paints nothing, and a reader frame without its surface.
 */
interface CardFrame {
  readonly key: string;
  readonly opacity: number;
  readonly width: number;
  readonly height: number;
  readonly coverPainted: boolean;
  readonly coverPulsing: boolean;
  /** The nearest ancestor that hides the card, when it is hidden: the flicker's source. */
  readonly hiddenBy: string;
}

interface Frame {
  readonly t: number;
  readonly path: string;
  readonly cards: readonly CardFrame[];
  readonly skeletons: number;
  readonly reader: { readonly surfaceOpaque: boolean; readonly loading: boolean } | null;
  readonly mainEmpty: boolean;
}

function installFrameSampler(): void {
  const w = window as unknown as { __frames: Frame[]; __framesOn: boolean };
  w.__frames = [];
  w.__framesOn = true;
  const opaque = (color: string): boolean => {
    if (color === 'transparent' || color === '') return false;
    const match = /rgba?\(([^)]+)\)/.exec(color);
    if (match === null) return true;
    const parts = (match[1] ?? '').split(/[ ,/]+/).filter(Boolean);
    return parts.length < 4 || Number(parts[3]) > 0.5;
  };
  const effectiveOpacity = (element: Element | null): number => {
    let value = 1;
    for (let node = element; node !== null && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.visibility === 'hidden') return 0;
      value *= Number(style.opacity);
    }
    return value;
  };
  const hider = (element: Element): string => {
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      const style = getComputedStyle(node);
      // Visibility inherits: the source is the outermost hidden ancestor, not the first one.
      const parentHidden =
        node.parentElement !== null && getComputedStyle(node.parentElement).visibility === 'hidden';
      if ((style.visibility === 'hidden' && !parentHidden) || Number(style.opacity) < 0.99) {
        const id = node.getAttribute('data-testid') ?? node.getAttribute('class') ?? '';
        const parent = node.parentElement?.getAttribute('data-testid') ?? '';
        return `${node.tagName.toLowerCase()}[${id.slice(0, 60)}] in ${parent} style="${node.getAttribute('style') ?? ''}" opacity=${style.opacity} visibility=${style.visibility}`;
      }
    }
    return '';
  };
  const coverPainted = (card: Element): boolean => {
    const slot = card.firstElementChild;
    if (slot === null) return false;
    const img = slot.querySelector('img');
    if (img !== null && img.complete && img.naturalWidth > 0) return true;
    // A pending image paints its own background; the slot around it paints the placeholder.
    return [slot, ...slot.querySelectorAll('*')].some(
      (node) =>
        opaque(getComputedStyle(node).backgroundColor) && node.getBoundingClientRect().height > 0,
    );
  };
  const pulsing = (card: Element): boolean =>
    [...card.querySelectorAll('*')].some((node) => getComputedStyle(node).animationName !== 'none');

  const sample = () => {
    if (w.__framesOn) {
      const cards: CardFrame[] = [];
      document
        .querySelectorAll(
          // Frame v2: the 2:3 aspect lives on the cover inside the card frame, not on
          // the card button (which also carries title/meta), so sample the frames.
          '[data-testid^="discover-section-"] [data-manga-card], [data-testid="search-results-grid"] [data-manga-card], [data-testid="discover-expanded-section"] [data-manga-card]',
        )
        .forEach((card, index) => {
          const rect = card.getBoundingClientRect();
          const grid = card.closest('[data-testid]')?.getAttribute('data-testid') ?? 'grid';
          cards.push({
            key: `${grid}#${index}:${card.textContent?.slice(0, 24) ?? ''}`,
            opacity: Math.round(effectiveOpacity(card) * 100) / 100,
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            coverPainted: coverPainted(card),
            coverPulsing: pulsing(card),
            hiddenBy: hider(card),
          });
        });
      const surface = document.querySelector('[data-testid="reader-surface"]');
      let surfaceOpaque = false;
      for (let node = surface; node !== null; node = node.parentElement) {
        if (opaque(getComputedStyle(node).backgroundColor)) {
          surfaceOpaque = true;
          break;
        }
      }
      const main = document.querySelector('main');
      w.__frames.push({
        t: Math.round(performance.now()),
        path: location.pathname,
        cards,
        skeletons: document.querySelectorAll('[data-slot="skeleton"], .animate-pulse').length,
        reader: location.pathname.startsWith('/reader/')
          ? { surfaceOpaque, loading: surface === null }
          : null,
        mainEmpty:
          surface === null && (main === null || (main.textContent ?? '').trim().length === 0),
      });
    }
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}

async function takeFrames(page: Page): Promise<Frame[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __frames: Frame[] };
    const frames = w.__frames;
    w.__frames = [];
    return frames;
  });
}

interface Flicker {
  readonly key: string;
  readonly t: number;
  readonly reason: string;
}

function cardFlickers(frames: readonly Frame[]): Flicker[] {
  const settled = new Map<string, { width: number; height: number }>();
  const found: Flicker[] = [];
  for (const frame of frames) {
    for (const card of frame.cards) {
      const box = settled.get(card.key);
      if (card.opacity < 0.05) {
        found.push({
          key: card.key,
          t: frame.t,
          reason: `invisible card (${card.opacity}) by ${card.hiddenBy}`,
        });
      }
      if (box !== undefined && card.opacity < 0.99) {
        found.push({
          key: card.key,
          t: frame.t,
          reason: `opacity dip to ${card.opacity} by ${card.hiddenBy}`,
        });
      }
      if (box !== undefined && (box.width !== card.width || box.height !== card.height)) {
        found.push({
          key: card.key,
          t: frame.t,
          reason: `resize ${box.width}x${box.height} -> ${card.width}x${card.height}`,
        });
      }
      if (!card.coverPainted && card.height > 0) {
        found.push({ key: card.key, t: frame.t, reason: 'cover paints nothing' });
      }
      if (card.opacity >= 0.99 && box === undefined) {
        settled.set(card.key, { width: card.width, height: card.height });
      }
    }
  }
  return found;
}

function readerFlickers(frames: readonly Frame[]): Flicker[] {
  const found: Flicker[] = [];
  for (const frame of frames) {
    if (frame.reader !== null && !frame.reader.loading && !frame.reader.surfaceOpaque) {
      found.push({ key: frame.path, t: frame.t, reason: 'reader frame without an opaque surface' });
    }
    if (frame.mainEmpty && frame.reader === null) {
      found.push({ key: frame.path, t: frame.t, reason: 'empty main region' });
    }
  }
  return found;
}

function summarize(items: readonly Flicker[]): string[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = `${item.key}: ${item.reason}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([reason, count]) => `${reason} (${count} frames)`);
}

/** Covers answer at staggered times, as a phone on a real network sees them. */
async function staggerCovers(page: Page): Promise<void> {
  let served = 0;
  await routeMangaDexImages(page, 'covers', async (route) => {
    served += 1;
    await new Promise((resolve) => setTimeout(resolve, 150 + ((served * 370) % 1_100)));
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'image/jpeg' },
      body: TINY_JPEG,
    });
  });
}

async function expectNoFlicker(
  testInfo: TestInfo,
  name: string,
  page: Page,
  frames: readonly Frame[],
  flickers: readonly Flicker[],
): Promise<void> {
  await testInfo.attach(`${name}-frames`, {
    body: JSON.stringify({ count: frames.length, flickers: summarize(flickers) }, null, 2),
    contentType: 'application/json',
  });
  if (flickers.length > 0) {
    await page.screenshot({ path: artifactPath(testInfo, `${name}-flicker.png`) });
  }
  expect(frames.length, `${name}: the sampler recorded frames`).toBeGreaterThan(10);
  expect(summarize(flickers), `${name}: flicker frames`).toEqual([]);
}

test.describe('mobile paint continuity', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(installFrameSampler);
  });

  test('Given covers arriving at varied times, When Discover and Search settle, scroll and open a title, Then every frame keeps cards visible, sized and painted', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await staggerCovers(page);
    await page.goto('/discover');
    await expect(page.getByTestId('discover-section-latest')).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(
        () =>
          page
            .locator('[data-testid^="discover-section-"] img')
            .evaluateAll((images) =>
              images.every((img) => (img as HTMLImageElement).complete === true),
            ),
        { timeout: 20_000 },
      )
      .toBe(true);
    // Scroll the page's scroller down and back (mobile WebKit has no mouse wheel).
    const scrollMain = (dy: number) =>
      page.evaluate((delta) => {
        const main = document.querySelector('main');
        const scroller =
          main !== null && main.scrollHeight > main.clientHeight ? main : document.scrollingElement;
        scroller?.scrollBy({ top: delta, behavior: 'instant' });
      }, dy);
    await scrollMain(900);
    await page.waitForTimeout(400);
    await scrollMain(-900);
    await page.waitForTimeout(400);
    const discover = await takeFrames(page);
    expect(discover.some((frame) => frame.cards.length > 0)).toBe(true);
    await expectNoFlicker(testInfo, 'discover', page, discover, cardFlickers(discover));

    // Opening a card lands on the detail page without an empty main frame.
    await page.getByTestId('discover-section-latest').getByRole('button').first().click();
    await expect(page).toHaveURL(/\/manga\//, { timeout: 30_000 });
    await expect(page.getByRole('button', { name: /Chapter 1 · The Summoner/ })).toBeVisible({
      timeout: 30_000,
    });
    // Keep sampling while the detail page settles (cover, glow, chapter list).
    await page.waitForTimeout(800);
    const detail = await takeFrames(page);
    await expectNoFlicker(testInfo, 'discover-to-detail', page, detail, readerFlickers(detail));

    // Search results: the same card, the same promise.
    await page.goto('/search');
    const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
    await expect(searchbox).toBeVisible({ timeout: 30_000 });
    await takeFrames(page);
    await expect(async () => {
      await searchbox.fill('kuro');
      await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 30_000 });
    await page.waitForTimeout(2_000);
    const search = await takeFrames(page);
    await expectNoFlicker(testInfo, 'search', page, search, cardFlickers(search));
  });

  test('Given reduced motion, When Discover covers load, Then no cover pulses or fades', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await staggerCovers(page);
    await page.goto('/discover');
    await expect(page.getByTestId('discover-section-latest')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(2_500);
    const frames = await takeFrames(page);
    const violations: Flicker[] = frames.flatMap((frame) =>
      frame.cards.flatMap((card) => [
        ...(card.coverPulsing ? [{ key: card.key, t: frame.t, reason: 'cover pulses' }] : []),
        ...(card.opacity > 0.01 && card.opacity < 0.99
          ? [{ key: card.key, t: frame.t, reason: `card fades (${card.opacity})` }]
          : []),
      ]),
    );
    await expectNoFlicker(testInfo, 'discover-reduced-motion', page, frames, [
      ...violations,
      ...cardFlickers(frames),
    ]);
  });

  test('Given detail, reader, the other chapter and back, When pages and chrome transition, Then every frame shows a themed surface and stable tap zones', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
    const first = page.getByRole('button', { name: /Chapter 1 · The Summoner/ });
    await expect(first).toBeVisible({ timeout: 30_000 });
    await takeFrames(page);
    await first.click({ force: true });
    await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
    const surface = page.getByTestId('reader-surface');
    const before = await surface.boundingBox();
    await showReaderControls(page);
    await page.keyboard.press('ArrowRight');
    await expect(page.getByText('2 / 37')).toBeVisible();
    await page.keyboard.press('h');
    await page.keyboard.press('h');
    expect(await surface.boundingBox(), 'tap-zone surface keeps its box').toEqual(before);

    // The last page, then past it: the end-of-chapter panel replaces the page on the same stage.
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(600);

    // Back to the detail page (the recorded feed lists one readable chapter), open it again
    // (a resume, not a cold start), then back again.
    await page.goBack();
    await expect(page).toHaveURL(/\/manga\//, { timeout: 30_000 });
    await expect(first).toBeVisible({ timeout: 30_000 });
    await first.click({ force: true });
    await expect(page).toHaveURL(/\/reader\//, { timeout: 30_000 });
    await expect(surface).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1_500);
    await page.goBack();
    await expect(page).toHaveURL(/\/manga\//, { timeout: 30_000 });
    await page.waitForTimeout(500);
    const frames = await takeFrames(page);
    expect(frames.some((frame) => frame.reader !== null)).toBe(true);
    await expectNoFlicker(testInfo, 'reader-transitions', page, frames, readerFlickers(frames));
  });
});
