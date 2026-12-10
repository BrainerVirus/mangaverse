import { devices, expect, test, type Page, type TestInfo } from '@playwright/test';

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
      const main = body?.querySelector('main');
      // Skip partially parsed markup, not empty frames after the document is ready.
      if (body && (main?.querySelector('h1') || document.readyState !== 'loading')) {
        const hasLink = (label: string) =>
          [...(main?.querySelectorAll('a') ?? [])].some(
            (link) => link.textContent.trim() === label && painted(link),
          );
        const heading = main?.querySelector('h1');
        const surface = hasLink('Start reading locally')
          ? 'landing'
          : hasLink('Open your library')
            ? 'app'
            : heading && painted(heading) && location.pathname === '/onboarding'
              ? 'onboarding'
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
  await expect(page.getByRole('link', { name: 'Open your library' })).toBeVisible();
  await expect(page.locator('[data-app-shell]')).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(async () => (await routingCookie())?.expires ?? 0).toBeGreaterThan(expiry);
  const frames = await startupFrames(page, info, 'returning');
  expect(paths).toEqual(['/']);
  expect(frames.filter((frame) => frame.surface !== 'app' || frame.path !== '/')).toEqual([]);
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

test('Given a fresh production app, when local reading is chosen, then onboarding hydrates and is interactive', async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Let the phone render while the lazy route is in flight, not only after it settles.
  await page.route('**/assets/onboarding.lazy-*.js', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });

  await sampleStartup(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Start reading locally' }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeVisible();
  const frames = await startupFrames(page, testInfo, 'landing-to-onboarding');
  expect(surfaceChanges(frames)).toEqual(['landing', 'onboarding']);
  expectTheme(frames, false, 'rgb(247, 245, 242)');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose your look' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Given completed setup with a saved dark theme, when the root opens, then only the dark app shell paints', async ({
  page,
}, testInfo) => {
  await page.goto('/onboarding');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('switch', { name: 'Dark appearance' }).click();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(12, 11, 10)');
  await page.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page).toHaveURL(/\/library$/);
  await sampleStartup(page);
  await expectReturningStartup(page, testInfo, true, 'rgb(12, 11, 10)');
});

test('Given an invited reader on a fresh phone, when the emailed code is verified, then they enter the app with their session', async ({
  page,
}, testInfo) => {
  const email = 'reader@example.test';
  const paths: string[] = [];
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
  expect(paths).toContain('/auth/v1/verify');
  expect(paths).not.toContain('/auth/v1/signup');
  await sampleStartup(page);
  await expectReturningStartup(page, testInfo, false, 'rgb(247, 245, 242)');
});

function surfaceChanges(frames: StartupFrame[]) {
  const surfaces = frames.map((frame) => frame.surface);
  return surfaces.filter((surface, index) => surface !== surfaces[index - 1]);
}

test('Given completed local setup with a missing routing cookie, when the root opens, then landing yields to the app in place once', async ({
  page,
  context,
}, testInfo) => {
  await page.goto('/onboarding');
  await page.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page).toHaveURL(/\/library$/);
  await expect
    .poll(async () => (await context.cookies()).map((cookie) => cookie.name))
    .toContain(ROUTING_COOKIE);
  await context.clearCookies({ name: ROUTING_COOKIE });
  await sampleStartup(page);
  const response = await page.goto('/');
  expect(response?.request().redirectedFrom()).toBeNull();
  await expect(page.getByRole('link', { name: 'Open your library' })).toBeVisible();
  const frames = await startupFrames(page, testInfo, 'missing-cookie');
  expect(surfaceChanges(frames)).toEqual(['landing', 'app']);
  expect(frames.filter((frame) => frame.path !== '/')).toEqual([]);
  await expect(page).toHaveURL(/\/$/);
});

for (const [path, title] of [
  ['/library', 'Library'],
  ['/discover', 'Discover'],
] as const) {
  test(`Given a ${title} deep link, when the server reads the onboarding hint, then the right surface paints`, async ({
    request,
  }) => {
    const fresh = await request.get(path, { maxRedirects: 0 });
    expect(fresh.status()).toBe(200);
    expect(await fresh.text()).toContain('Welcome to MangaVerse');
    const done = await request.get(path, {
      headers: { cookie: 'mangaverse_onboarding=done' },
      maxRedirects: 0,
    });
    expect(done.status()).toBe(200);
    const html = await done.text();
    expect(html).not.toContain('Welcome to MangaVerse');
    expect(html).toContain(`>${title}</h1>`);
  });
}
