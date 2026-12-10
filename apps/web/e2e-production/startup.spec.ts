import { devices, expect, test } from '@playwright/test';

test.use({
  ...devices['Pixel 7'],
  serviceWorkers: 'block',
});

test('Given a fresh phone, when the server document paints before hydration, then the themed landing offers only local reading and invited sign-in', async ({
  page,
}, testInfo) => {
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
});

test('Given a fresh production app, when local reading is chosen, then onboarding hydrates and is interactive', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('/');
  await page.getByRole('link', { name: 'Start reading locally' }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose your look' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Given an invited reader on a fresh phone, when the emailed code is verified, then they enter the app with their session', async ({
  page,
}) => {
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
