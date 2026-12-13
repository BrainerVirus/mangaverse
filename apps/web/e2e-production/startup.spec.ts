import { devices, expect, test, type Page, type TestInfo } from '@playwright/test';

import { E2E_ACCOUNT_EMAIL, mockSupabaseSignIn } from './helpers.js';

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
        const hasLink = (label: string) =>
          [...(body.querySelectorAll('a') ?? [])].some(
            (link) => link.textContent.trim() === label && painted(link),
          );
        const shell = body.querySelector('[data-app-shell]');
        const pending = body.querySelector('output[aria-label="Loading page"]');
        const heading = body.querySelector('h1');
        const surface = hasLink('Start reading locally')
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
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  await page.getByLabel('One-time code').fill('123456');
  await page.getByRole('button', { name: 'Verify code', exact: true }).click();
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
  // `/` is the landing until the local session is confirmed; a signed-in visitor is
  // then handed to their library. Signed-out visitors would stay on the landing.
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.locator('[data-app-shell]')).toBeVisible();
  await expect(page).toHaveURL(/\/library$/);
  await expect.poll(async () => (await routingCookie())?.expires ?? 0).toBeGreaterThan(expiry);
  const frames = await startupFrames(page, info, 'returning');
  expect(paths.every((path) => path === '/' || path === '/library')).toBe(true);
  expect(frames.filter((frame) => frame.surface === 'onboarding')).toEqual([]);
  expect(frames.some((frame) => frame.surface === 'app')).toBe(true);
  expectTheme(frames, dark, canvas);
}

test('Given a fresh phone, when the server document paints before hydration, then the themed landing offers only local reading and invited sign-in', async ({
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
  await expect(page.getByRole('heading', { name: 'MangaVerse', exact: true })).toBeVisible();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(38, 52, 73)');
  await expect(page.getByRole('link')).toHaveText(['Start reading locally', 'Sign in if invited']);
  await expect(page.locator('form')).toHaveCount(0);
  const links = await page.getByRole('link').all();
  const boxes = await Promise.all(links.map((link) => link.boundingBox()));
  expect(boxes.every((box) => box !== null && box.height >= 44)).toBe(true);
  const frames = await startupFrames(page, testInfo, 'before-hydration');
  expect(frames.filter((frame) => frame.surface !== 'landing')).toEqual([]);
  expectTheme(frames, true, 'rgb(38, 52, 73)');
});

test('Given a fresh production app, when local reading is chosen, then sign-in opens and onboarding hydrates and is interactive', async ({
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
  // The gate turns the local-reading link away until an invited account is confirmed.
  await page.getByRole('link', { name: 'Start reading locally' }).click();
  await expect(page).toHaveURL(/signIn=true/);
  expect(new URL(page.url()).searchParams.get('redirect')).toBe('/onboarding');
  await expect(page.getByRole('heading', { name: 'MangaVerse', exact: true })).toBeVisible();
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: 20_000 });

  await signIn(page);
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeVisible();
  const frames = await startupFrames(page, testInfo, 'landing-to-onboarding');
  expect(surfaceChanges(frames)).toEqual(['landing', 'onboarding']);
  expectTheme(frames, false, 'rgb(255, 246, 229)');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose your look' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Given completed setup with a saved dark theme, when the root opens, then the signed-in visitor reaches the dark app shell', async ({
  page,
}, testInfo) => {
  await mockSupabaseSignIn(page);
  await page.goto('/?signIn=true');
  await signIn(page);
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: 30_000 });
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('switch', { name: 'Dark appearance' }).click();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(22, 17, 14)');
  await page.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page).toHaveURL(/\/library$/);
  await sampleStartup(page);
  await expectReturningStartup(page, testInfo, true, 'rgb(22, 17, 14)');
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
    if (path === '/auth/v1/verify') {
      return route.fulfill({
        headers,
        json: {
          access_token: 'fixture-access',
          refresh_token: 'fixture-refresh',
          expires_in: 3600,
          user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email },
        },
      });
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
  await page.getByRole('link', { name: 'Sign in if invited' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  await expect(page.getByText(/If that email has an account/)).toBeVisible();
  await page.getByLabel('One-time code').fill('123456');
  await page.getByRole('button', { name: 'Verify code' }).click();
  await page.getByRole('button', { name: 'Keep local only' }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page).toHaveURL(/\/library$/);
  const settings = page
    .getByRole('link', { name: 'Settings', exact: true })
    .filter({ visible: true });
  await settings.click();
  await page.getByRole('button', { name: /^App Content filters/ }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  expect(paths).toContain('/auth/v1/otp');
  expect(paths).toContain('/api/auth/verify');
  expect(paths).not.toContain('/auth/v1/verify');
  expect(paths).not.toContain('/auth/v1/signup');
  await sampleStartup(page);
  await expectReturningStartup(page, testInfo, false, 'rgb(255, 246, 229)');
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
  await page.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page).toHaveURL(/\/library$/);
  await expect
    .poll(async () => (await context.cookies()).map((cookie) => cookie.name))
    .toContain(ROUTING_COOKIE);
  await context.clearCookies({ name: ROUTING_COOKIE });
  await sampleStartup(page);
  const response = await page.goto('/');
  expect(response?.request().redirectedFrom()).toBeNull();
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  const frames = await startupFrames(page, testInfo, 'missing-cookie');
  expect(surfaceChanges(frames.filter((frame) => frame.surface !== 'empty'))).toEqual([
    'landing',
    'app',
  ]);
  expect(frames.every((frame) => frame.path === '/' || frame.path === '/library')).toBe(true);
  await expect(page).toHaveURL(/\/library$/);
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
    await page.route('**/api.mangadex.org/**', (route) => {
      providerRequests.push(route.request().url());
      return route.fulfill({ status: 403, body: '{}' });
    });
    await sampleStartup(page);
    const response = await page.goto(path);
    expect(response?.request().redirectedFrom()).toBeNull();
    await expect(page).toHaveURL(/[?&]signIn=true/);
    const redirect = new URL(page.url()).searchParams.get('redirect');
    expect(redirect).toBe(path);
    await expect(page.getByRole('heading', { name: 'MangaVerse', exact: true })).toBeVisible();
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
