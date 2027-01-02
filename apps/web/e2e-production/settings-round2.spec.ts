import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';

import { goToSettings, test } from './helpers.js';

test.describe.configure({ timeout: 120_000 });
test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  serviceWorkers: 'block',
  reducedMotion: 'no-preference',
  actionTimeout: 15_000,
  // The non-owner flow signs in at a fake auth boundary; no credentials in traces.
  trace: 'off',
});

interface Frame {
  path: string;
  headings: string[];
  chromeCovered: boolean;
  fallback: boolean;
  overlay: boolean;
  overlayOpen: boolean;
  overlayExiting: boolean;
}

declare global {
  interface Window {
    settingsRound2Frames?: { stop: () => Frame[] };
  }
}

async function sampleFrames(page: Page, overlaySelector?: string) {
  await page.evaluate((selector) => {
    const frames: Frame[] = [];
    let request = 0;
    const draws = (element: Element) => {
      if (element.getClientRects().length === 0) return false;
      for (let node: Element | null = element; node !== null; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (Number(style.opacity) === 0 || style.visibility !== 'visible') return false;
      }
      return true;
    };
    const sample = () => {
      const outlet = document.querySelector('main#main-content')?.lastElementChild;
      const headings = Array.from((outlet ?? document).querySelectorAll('h1'))
        .filter(draws)
        .map((heading) => heading.textContent.trim());
      const bar = document.querySelector('[data-mobile-bottom-nav]');
      const barBox = bar?.getBoundingClientRect();
      const overlay =
        selector === undefined ? [] : Array.from(document.querySelectorAll(selector)).filter(draws);
      frames.push({
        path: location.pathname,
        headings,
        chromeCovered:
          barBox !== undefined &&
          barBox.height > 0 &&
          [0.1, 0.5, 0.9].some(
            (fraction) =>
              !bar?.contains(
                document.elementFromPoint(
                  barBox.left + barBox.width * fraction,
                  barBox.top + barBox.height / 2,
                ),
              ),
          ),
        fallback: document.querySelector('[data-onboarding-fallback]') !== null,
        overlay: overlay.length > 0,
        overlayOpen: overlay.some((node) => node.hasAttribute('data-open')),
        overlayExiting: overlay.some((node) => node.hasAttribute('data-closed')),
      });
      request = requestAnimationFrame(sample);
    };
    sample();
    window.settingsRound2Frames = {
      stop: () => {
        cancelAnimationFrame(request);
        return frames;
      },
    };
  }, overlaySelector);
}

async function stopFrames(page: Page, info: TestInfo, name: string) {
  const frames = await page.evaluate(() => {
    if (window.settingsRound2Frames === undefined) throw new Error('Frame sampler was not started');
    return window.settingsRound2Frames.stop();
  });
  await info.attach(`${name}.json`, {
    body: JSON.stringify(frames),
    contentType: 'application/json',
  });
  expect(frames.length, 'sampled frames').toBeGreaterThan(5);
  return frames;
}

const settingsRows = [
  ['App', '/settings/app', 'App settings'],
  ['Reader', '/settings/reader', 'Reader settings'],
  ['Theme', '/theme', 'Theme'],
  ['Smart shelves', '/settings/shelves', 'Smart shelves'],
  ['Profile', '/profile', 'Profile'],
  ['Store', '/extensions', 'Store'],
  ['Backup & restore', '/backup', 'Backup & Restore'],
  ['Storage', '/storage', 'Storage'],
  ['Theme editor', '/advanced/theme', 'Theme editor'],
  ['Diagnostics', '/advanced/diagnostics', 'Diagnostics'],
  ['Migration', '/advanced/migration', 'Migration'],
] as const;
type HubRow = (typeof settingsRows)[number];

async function expectCleanSwap(
  page: Page,
  info: TestInfo,
  from: string,
  to: string,
  action: () => Promise<unknown>,
) {
  await sampleFrames(page);
  await action();
  await expect(page.getByRole('heading', { level: 1, name: to, exact: true })).toBeVisible();
  // Covers the route enter and catches a late reappearance of the old content.
  await page.waitForTimeout(350);
  const frames = await stopFrames(page, info, `${from} to ${to}`);
  const broken = frames.filter(
    (frame) => frame.headings.length !== 1 || frame.chromeCovered || frame.fallback,
  );
  expect(broken, 'blank/overlapping outlet or chrome leaking across surfaces').toEqual([]);
  const headings = frames.map((frame) => frame.headings[0]);
  expect(headings.filter((title, index) => index === 0 || title !== headings[index - 1])).toEqual([
    from,
    to,
  ]);
}

async function auditRows(
  page: Page,
  info: TestInfo,
  hubTitle: 'Settings' | 'Advanced',
  hubPath: string,
  role: 'button' | 'link',
  rows: readonly HubRow[],
) {
  const hub = page.getByRole('region', { name: hubTitle, exact: true });
  await expect(hub.getByRole(role)).toHaveCount(rows.length);
  // These journeys share one page and its history; each Back is the next row's starting point.
  await rows.reduce(async (previous, [row, path, title]) => {
    await previous;
    await test.step(row, async () => {
      await expectCleanSwap(page, info, hubTitle, title, () =>
        hub
          .getByRole(role)
          .filter({ has: page.getByText(row, { exact: true }) })
          .tap(),
      );
      await expect(page).toHaveURL((url) => url.pathname === path);
      await expectCleanSwap(page, info, title, hubTitle, () => page.goBack());
      await expect(page).toHaveURL((url) => url.pathname === hubPath);
    });
  }, Promise.resolve());
}

async function openSettings(page: Page) {
  await goToSettings(page);
  await expect(
    page.getByRole('heading', { name: 'Settings', level: 1, exact: true }),
  ).toBeVisible();
}

async function openAppSettings(page: Page) {
  await openSettings(page);
  await page.getByRole('button', { name: /^App, / }).tap();
  await expect(page.getByRole('heading', { name: 'App settings', level: 1 })).toBeVisible();
}

test('Given Settings on a phone, when every row opens and Back is used, then only one page paints per frame', async ({
  page,
  durableOnboarding,
}, info) => {
  await openSettings(page);
  await auditRows(page, info, 'Settings', '/settings', 'button', settingsRows);
});

test('Given Advanced on a phone, when each public tool opens and Back is used, then only one page paints per frame', async ({
  page,
  durableOnboarding,
}, info) => {
  await page.goto('/advanced');
  await expect(
    page.getByRole('heading', { name: 'Advanced', level: 1, exact: true }),
  ).toBeVisible();
  await auditRows(page, info, 'Advanced', '/advanced', 'link', settingsRows.slice(-3));
});

async function expectSingleDismissal(
  page: Page,
  info: TestInfo,
  name: string,
  selector: string,
  surface: Locator,
  dismiss: () => Promise<void>,
) {
  await expect(surface).toBeVisible();
  await page.waitForTimeout(350);
  await sampleFrames(page, selector);
  await dismiss();
  await expect(surface).toBeHidden();
  // Keep sampling past the exit; a hidden final locator alone misses a one-frame reopen.
  await page.waitForTimeout(450);
  const frames = await stopFrames(page, info, name);
  const gone = frames.findIndex((frame) => !frame.overlay);
  expect(gone, 'present at the start and leaves by the end').toBeGreaterThan(0);
  expect(
    frames.slice(gone).filter((frame) => frame.overlay),
    'painted after exit',
  ).toEqual([]);
  const exiting = frames.findIndex((frame) => frame.overlayExiting);
  if (exiting !== -1) {
    expect(
      frames.slice(exiting + 1).filter((frame) => frame.overlayOpen),
      'reopened',
    ).toEqual([]);
  }
}

test('Given App settings on a phone, when a switch is toggled and the More sheet is dismissed, then no overlay reopens', async ({
  page,
  quickOnboarding,
}, info) => {
  await openAppSettings(page);
  const transparency = page.getByRole('switch', { name: 'Transparency' });
  await expect(transparency).toBeChecked();
  await transparency.tap();
  await expect(transparency).not.toBeChecked();
  await expect(page.locator('html')).toHaveAttribute('data-transparency', 'solid');
  await transparency.tap();
  await expect(transparency).toBeChecked();
  await expect(page.locator('html')).not.toHaveAttribute('data-transparency');

  await page.getByRole('button', { name: 'Open navigation menu' }).tap();
  const more = page.getByRole('dialog', { name: 'More', exact: true });
  await expectSingleDismissal(
    page,
    info,
    'More closes',
    '[role="dialog"], .glass-scrim',
    more,
    () => more.getByRole('button', { name: 'Close', exact: true }).tap(),
  );
  await expect(page).toHaveURL(/\/settings\/app$/);
});

// The Select primitive's own suite covers the in-flight exit animation. Here the route
// must not reopen a disposed listbox or leave its trigger in the expanded state.
test('Given an open Settings select, when Locale is dismissed, then the listbox stays disposed', async ({
  page,
  quickOnboarding,
}, info) => {
  await openAppSettings(page);
  const locale = page.getByRole('combobox', { name: 'Language', exact: true });
  const options = page.getByRole('listbox');
  await locale.tap();
  await expectSingleDismissal(page, info, 'Locale closes', '[role="listbox"]', options, () =>
    options.getByRole('option', { name: 'English', exact: true }).tap(),
  );
  await expect(locale).toHaveAttribute('aria-expanded', 'false');
});

async function expectUnavailable(page: Page) {
  const panel = page.getByRole('region', { name: 'Invites', exact: true });
  await expect(panel.getByText('This page isn’t available.', { exact: true })).toBeVisible();
  await expect(
    panel.locator(
      'button:not([data-page-back]), input, textarea, select, [role="button"], [role="combobox"], a[href]',
    ),
  ).toHaveCount(0);
}

test('Given a signed-out visitor, when Invites is opened directly, then the gate lands on the landing sign-in and no admin request is made', async ({
  page,
}) => {
  let requests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/invite-admin') requests += 1;
  });
  await page.goto('/advanced/invites');
  // No app route, Invites included, paints for a signed-out visitor: the gate keeps
  // the path for the sign-in and shows only the landing.
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === '/' &&
      url.searchParams.get('signIn') === 'true' &&
      url.searchParams.get('redirect') === '/advanced/invites',
    { timeout: 30_000 },
  );
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Invites', exact: true })).toHaveCount(0);
  expect(requests).toBe(0);
});

test('Given a signed-in non-owner, when Invites is opened directly, then the server denial stays an unavailable note with no controls', async ({
  page,
  durableOnboarding,
}) => {
  const fakeAddress = 'non-owner@example.test';
  await page.route('http://supabase.e2e.test/**', async (route) => {
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers':
        'authorization, apikey, content-type, accept-profile, content-profile',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const path = new URL(route.request().url()).pathname;
    if (path === '/auth/v1/verify') {
      return route.fulfill({
        headers,
        json: {
          access_token: 'e2e-non-owner',
          refresh_token: 'e2e-refresh',
          expires_in: 3600,
          user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email: fakeAddress },
        },
      });
    }
    if (path === '/rest/v1/accounts') return route.fulfill({ headers, json: [{ generation: 0 }] });
    if (path === '/rest/v1/rpc/pull') {
      return route.fulfill({
        headers,
        json: { cursor: 0, has_more: false, records: [], setting_fields: [] },
      });
    }
    if (path === '/rest/v1/rpc/push') {
      return route.fulfill({
        headers,
        json: { accepted: [], rejected: [], server_time: new Date().toISOString() },
      });
    }
    return route.fulfill({ headers, json: {} });
  });
  await openAppSettings(page);
  // The shared fixture already holds the owner device's session; end it so the
  // non-owner can sign in through the gate's landing form.
  await page.getByRole('button', { name: 'Sign out', exact: true }).tap();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === '/' &&
      url.searchParams.get('signIn') === 'true' &&
      url.searchParams.get('redirect') === '/settings/app',
    { timeout: 20_000 },
  );
  await page.getByLabel('Email', { exact: true }).fill(fakeAddress);
  await page.getByRole('button', { name: 'Email me a code', exact: true }).tap();
  await page.getByLabel('One-time code').fill('123456');
  const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  await expect(preview.getByRole('button', { name: 'Keep local only' })).toHaveCount(0);
  await preview.getByRole('button', { name: 'Upload library', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible({
    timeout: 20_000,
  });

  const denial = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/invite-admin' &&
      response.request().method() === 'POST',
  );
  await page.goto('/advanced/invites');
  expect((await denial).status()).toBe(404);
  await expectUnavailable(page);
});
