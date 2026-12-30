import { devices, expect, type Page, type TestInfo } from '@playwright/test';

import {
  E2E_ACCOUNT_EMAIL,
  finishOnboarding,
  goToSettings,
  mockSupabaseSignIn,
  test,
} from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

test.describe.configure({ timeout: 90_000 });

test.use({
  viewport: async ({ viewport }, use, info) => {
    await use(info.project.name === 'chromium' ? devices['Pixel 7'].viewport : viewport);
  },
  userAgent: async ({ userAgent }, use, info) => {
    await use(info.project.name === 'chromium' ? devices['Pixel 7'].userAgent : userAgent);
  },
  deviceScaleFactor: async ({ deviceScaleFactor }, use, info) => {
    await use(
      info.project.name === 'chromium' ? devices['Pixel 7'].deviceScaleFactor : deviceScaleFactor,
    );
  },
  isMobile: true,
  hasTouch: true,
  serviceWorkers: 'block',
});

type StartupFrame = {
  time: number;
  path: string;
  surface: 'landing' | 'app' | 'onboarding' | 'empty';
  dark: boolean;
  canvas: string;
};

declare global {
  interface Window {
    startupFrames?: StartupFrame[];
  }
}

const ROUTING_COOKIE = 'mangaverse_onboarding';

/**
 * Records, every frame, which surface is on screen. The account gate must never let
 * app content paint before the local session is confirmed, so "app" means the shell
 * is painted AND the router is not still showing its pending marker (a shell with
 * only the pending marker is the existing loading shell, not app content).
 */
async function sampleStartup(page: Page) {
  await page.addInitScript(() => {
    const frames: StartupFrame[] = [];
    window.startupFrames = frames;
    const painted = (element: Element) => {
      if (!element.getClientRects().length) return false;
      if (getComputedStyle(element).visibility !== 'visible') return false;
      let opacity = 1;
      for (let node: Element | null = element; node; node = node.parentElement) {
        opacity *= Number(getComputedStyle(node).opacity);
      }
      return opacity >= 0.05;
    };
    const sample = (time: number) => {
      const body = document.querySelector('body');
      // Skip partially parsed markup, not empty frames after the document is ready.
      if (body && (body.querySelector('h1') || document.readyState !== 'loading')) {
        const landing = body.querySelector('[data-landing]');
        const shell = body.querySelector('[data-app-shell]');
        const pending = body.querySelector('output[aria-label="Loading page"]');
        const heading = body.querySelector('h1');
        const surface =
          landing !== null && painted(landing)
            ? 'landing'
            : heading && painted(heading) && location.pathname.startsWith('/onboarding')
              ? 'onboarding'
              : shell !== null && painted(shell) && pending === null
                ? 'app'
                : 'empty';
        frames.push({
          time: Math.round(time),
          path: location.pathname,
          surface,
          dark: document.documentElement.classList.contains('dark'),
          canvas: getComputedStyle(body).backgroundColor,
        });
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

async function startupFrames(page: Page, info: TestInfo, label: string): Promise<StartupFrame[]> {
  const frames = await page.evaluate(async () => {
    // Include settled frames rather than stopping at the DOM commit that made a locator visible.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    return window.startupFrames ?? [];
  });
  await info.attach(`${label}-frames`, {
    body: JSON.stringify(frames),
    contentType: 'application/json',
  });
  expect(frames[0], 'the initial document must have at least one sampled frame').toBeDefined();
  return frames;
}

function expectTheme(frames: StartupFrame[], dark: boolean, canvas: string) {
  expect(frames.filter((frame) => frame.dark !== dark || frame.canvas !== canvas)).toEqual([]);
}

/** No frame may ever show the app or setup to a signed-out visitor. */
function expectNoAppContent(frames: StartupFrame[]) {
  expect(
    frames.filter((frame) => frame.surface === 'app' || frame.surface === 'onboarding'),
  ).toEqual([]);
}

async function signIn(page: Page): Promise<void> {
  await mockSupabaseSignIn(page);
  await page.getByLabel('Email').fill(E2E_ACCOUNT_EMAIL);
  await page.getByRole('button', { name: 'Email me a code', exact: true }).click();
  await page.getByLabel('One-time code').fill('123456');
  const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  await preview.getByRole('button', { name: 'Keep local only' }).click();
  await expect(preview).toBeHidden({ timeout: 20_000 });
}

async function expectReturningStartup(page: Page, info: TestInfo, dark: boolean, canvas: string) {
  const context = page.context();
  const routingCookie = async () =>
    (await context.cookies()).find((cookie) => cookie.name === ROUTING_COOKIE);
  await expect.poll(async () => (await routingCookie())?.value).toBe('done');
  const cookie = await routingCookie();
  if (!cookie) throw new Error('Missing completed-setup routing hint');
  // Preserve the first-paint routing hint but shorten its expiry. The gate renews it
  // after SQLite answers, so the sample catches regressions past SSR/hydration.
  const expiry = Math.floor(Date.now() / 1000) + 120;
  await context.addCookies([{ ...cookie, expires: expiry }]);
  const paths: string[] = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) {
      const { pathname, search } = new URL(frame.url());
      const path = pathname + search;
      if (paths.at(-1) !== path) paths.push(path);
    }
  });
  const response = await page.goto('/');
  expect(response?.request().redirectedFrom()).toBeNull();
  // The routing hint keeps the landing off the screen while the local session is confirmed;
  // the reader is then handed to Discover. A first visit has no hint and stays on the landing.
  await expect(page.locator('[data-app-shell]')).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/discover$/);
  await expect.poll(async () => (await routingCookie())?.expires ?? 0).toBeGreaterThan(expiry);
  const frames = await startupFrames(page, info, 'returning');
  expect(paths.every((path) => path === '/' || path === '/discover')).toBe(true);
  expect(
    frames.filter((frame) => frame.surface === 'onboarding' || frame.surface === 'landing'),
  ).toEqual([]);
  expect(frames.some((frame) => frame.surface === 'app')).toBe(true);
  expectTheme(frames, dark, canvas);
}

test('Given a fresh phone, when the server document paints before hydration, then the themed landing paints its hero and action card with no app content', async ({
  page,
}, testInfo) => {
  await sampleStartup(page);
  await page.addInitScript(() => {
    localStorage.setItem('mangaverse.theme.paint', 'dark|#263449|#eaf1ff');
  });
  // Keep theme-boot.js and the real CSS; do not let the router correct bad server markup.
  await page.route('**/assets/*.js', (route) => route.abort());
  const response = await page.goto('/');
  await testInfo.attach('entry-before-hydration', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  expect(response?.request().redirectedFrom()).toBeNull();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Your manga shelf, everywhere you read.' }),
  ).toBeVisible();
  await expect(page.getByText('MangaVerse', { exact: true })).toBeVisible();
  await expect(page.locator('[data-landing-panel]')).toBeVisible();
  // The action card's lazy sign-in flow has not hydrated yet: its form-shaped skeleton
  // paints the panel with the polite status instead of the form or a Sync panel.
  await expect(page.locator('form')).toHaveCount(0);
  await expect(page.locator('[data-landing-panel] output')).toHaveText('Opening sign-in…');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(38, 52, 73)');
  await expect(page.locator('[data-app-shell]')).toHaveCount(0);
  const frames = await startupFrames(page, testInfo, 'before-hydration');
  expect(frames.filter((frame) => frame.surface !== 'landing')).toEqual([]);
  expectTheme(frames, true, 'rgb(38, 52, 73)');
});

test('Given a fresh production app, when the hosted landing opens, then sign-in is offered directly and onboarding hydrates and is interactive', async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Let the phone render while the lazy route is in flight, not only after it settles.
  await page.route('**/assets/onboarding.lazy-*.js', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await mockSupabaseSignIn(page);

  await sampleStartup(page);
  await page.goto('/');
  // The hosted gate opens straight into the focused sign-in flow: no dead local-reading
  // button that would only loop back here.
  await expect(
    page.getByRole('heading', { level: 1, name: 'Your manga shelf, everywhere you read.' }),
  ).toBeVisible();
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: 20_000 });
  expect(new URL(page.url()).searchParams.get('signIn')).toBeNull();
  await expect(page.getByRole('link', { name: 'Start reading locally' })).toHaveCount(0);

  await signIn(page);
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeVisible();
  const frames = await startupFrames(page, testInfo, 'landing-to-onboarding');
  expect(surfaceChanges(frames)).toEqual(['landing', 'onboarding']);
  expectTheme(frames, false, 'rgb(247, 244, 237)');
  await page.getByRole('button', { name: 'Get started', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Make it yours' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Given completed setup with a saved dark theme, when the root opens, then the signed-in visitor reaches the dark app shell', async ({
  page,
}, testInfo) => {
  await mockSupabaseSignIn(page);
  await page.goto('/?signIn=true');
  await signIn(page);
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: 30_000 });
  await page.getByRole('button', { name: 'Get started', exact: true }).click();
  await page.getByRole('radio', { name: 'Dark' }).click();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(20, 17, 16)');
  await finishOnboarding(page);
  await expect(page).toHaveURL(/\/library$/);
  await sampleStartup(page);
  await expectReturningStartup(page, testInfo, true, 'rgb(20, 17, 16)');
});

test('Given an invited reader on a fresh phone, when the emailed code is verified, then they enter the app with their session', async ({
  page,
}, testInfo) => {
  const email = E2E_ACCOUNT_EMAIL;
  const paths: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/auth/verify')) paths.push('/api/auth/verify');
  });
  await page.route('**://supabase.e2e.test/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers':
        'authorization, apikey, content-type, accept-profile, content-profile',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    paths.push(path);
    if (path === '/auth/v1/otp') {
      expect(request.postDataJSON()).toMatchObject({ create_user: false });
      return route.fulfill({ headers, json: {} });
    }
    if (path === '/rest/v1/accounts') {
      return route.fulfill({ headers, json: [{ generation: 0 }] });
    }
    if (path === '/rest/v1/rpc/pull') {
      return route.fulfill({
        headers,
        json: { cursor: 0, has_more: false, records: [], setting_fields: [] },
      });
    }
    return route.fulfill({ status: 404, headers, json: {} });
  });

  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a code', exact: true }).click();
  await expect(page.getByText(/If that email has an account/)).toBeVisible();
  await page.getByLabel('One-time code').fill('123456');
  await expect(page.getByRole('dialog', { name: /Upload this device’s library/ })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole('button', { name: 'Keep local only' }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await finishOnboarding(page);
  await expect(page).toHaveURL(/\/library$/);
  await goToSettings(page);
  await page.getByRole('button', { name: /^App, / }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  expect(paths).toContain('/auth/v1/otp');
  expect(paths).toContain('/api/auth/verify');
  expect(paths).not.toContain('/auth/v1/verify');
  expect(paths).not.toContain('/auth/v1/signup');
  await sampleStartup(page);
  await expectReturningStartup(page, testInfo, false, 'rgb(247, 244, 237)');
});

function surfaceChanges(frames: StartupFrame[]) {
  const surfaces = frames.map((frame) => frame.surface);
  return surfaces.filter((surface, index) => surface !== surfaces[index - 1]);
}

test('Given completed local setup with a missing routing cookie, when the root opens, then landing yields to the app in place once', async ({
  page,
  context,
}, testInfo) => {
  await mockSupabaseSignIn(page);
  await page.goto('/?signIn=true');
  await signIn(page);
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: 30_000 });
  await finishOnboarding(page);
  await expect(page).toHaveURL(/\/library$/);
  await expect
    .poll(async () => (await context.cookies()).map((cookie) => cookie.name))
    .toContain(ROUTING_COOKIE);
  await context.clearCookies({ name: ROUTING_COOKIE });
  await sampleStartup(page);
  const response = await page.goto('/');
  expect(response?.request().redirectedFrom()).toBeNull();
  await expect(page.locator('[data-app-shell]')).toBeVisible({ timeout: 30_000 });
  const frames = await startupFrames(page, testInfo, 'missing-cookie');
  expect(surfaceChanges(frames.filter((frame) => frame.surface !== 'empty'))).toEqual([
    'landing',
    'app',
  ]);
  expect(frames.every((frame) => frame.path === '/' || frame.path === '/discover')).toBe(true);
  await expect(page).toHaveURL(/\/discover$/);
});

for (const path of [
  '/library',
  '/discover',
  '/search',
  '/settings/app',
  '/onboarding',
  '/manga/dev-md-dc332d04-d3b0-413c-a767-70f5e451b031',
  '/reader/dev-md-ch-1',
] as const) {
  test(`Given a signed-out ${path} deep link, when it opens, then only the landing paints and no app content or provider request appears`, async ({
    page,
  }, testInfo) => {
    const providerRequests: string[] = [];
    await routeMangaDex(page, 'all', (route, target) => {
      providerRequests.push(target);
      return route.fulfill({ status: 403, body: '{}' });
    });
    await sampleStartup(page);
    const response = await page.goto(path);
    expect(response?.request().redirectedFrom()).toBeNull();
    await expect(page).toHaveURL(/[?&]signIn=true/);
    const redirect = new URL(page.url()).searchParams.get('redirect');
    expect(redirect).toBe(path);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your manga shelf, everywhere you read.' }),
    ).toBeVisible();
    await expect(page.getByLabel('Email')).toBeVisible({ timeout: 20_000 });
    const frames = await startupFrames(page, testInfo, 'signed-out-deep-link');
    expectNoAppContent(frames);
    expect(providerRequests).toEqual([]);
  });
}

for (const [path, title] of [
  ['/library', 'Library'],
  ['/discover', 'Discover'],
] as const) {
  test(`Given a ${title} deep link, when the server renders it, then no app content is baked into the document for either cookie`, async ({
    request,
  }) => {
    for (const cookie of [undefined, 'mangaverse_onboarding=done']) {
      const response = await request.get(path, {
        ...(cookie === undefined ? {} : { headers: { cookie } }),
        maxRedirects: 0,
      });
      expect(response.status()).toBe(200);
      const html = await response.text();
      expect(html).not.toContain('Welcome to MangaVerse');
      expect(html).not.toContain(`>${title}</h1>`);
    }
  });
}

test('Given a background part whose file never arrives, Then the page stays and the file is asked for again', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  let asked = 0;
  await page.route(/\/assets\/DefaultCatalogShopsHost-[^/]+\.js$/, (route) => {
    asked += 1;
    return route.abort();
  });
  await page.goto('/settings');
  await expect.poll(() => asked, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toHaveCount(0);
});
