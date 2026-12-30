import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import {
  finishOnboarding,
  routeAuthBroker,
  switchToSpanish,
  test,
  waitForPingQuiet,
} from './helpers.js';

test.describe.configure({ timeout: 120_000 });

const TOKEN = 'k'.repeat(43);
const LINK = `/invite#${TOKEN}`;
const GUEST = 'nuevo@example.com';
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 834, height: 1112 },
  { width: 1440, height: 900 },
  { width: 2560, height: 1440 },
  { width: 3840, height: 2160 },
] as const;

interface FakeInvite {
  state: 'open' | 'gone' | 'down';
  readonly actions: string[];
}

declare global {
  interface Window {
    inviteOffered?: boolean;
  }
}

/** The `accounts` function and Supabase Auth behind the real broker: a link that works once. */
async function fakeInvite(page: Page): Promise<FakeInvite> {
  const invite: FakeInvite = { state: 'open', actions: [] };
  await routeAuthBroker(page.context(), async (url, init) => {
    const { pathname } = new URL(String(url));
    if (pathname === '/rest/v1/accounts') return Response.json([{ generation: 0 }]);
    if (pathname !== '/functions/v1/accounts/invite') {
      return Response.json({
        access_token: 'e2e-access',
        refresh_token: 'fixture-cookie',
        expires_in: 3600,
        user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email: GUEST },
      });
    }
    const { action } = JSON.parse(String(init?.body)) as { action: string };
    invite.actions.push(action);
    if (invite.state === 'down') return Response.json({}, { status: 502 });
    if (invite.state === 'gone') return Response.json({ status: 'gone' });
    if (action === 'peek')
      return Response.json({
        status: 'open',
        email: GUEST,
        expiresAt: '2026-12-31T12:00:00+00:00',
      });
    invite.state = 'gone';
    return Response.json({ status: 'open', tokenHash: 'one-time' });
  });
  return invite;
}

const title = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const LIVE = 'You are invited to MangaVerse';
const DEAD = 'This link no longer works';

/** The art clears the words, nothing spills, and the controls can be tapped. */
async function expectSoundLayout(page: Page, name: string) {
  const issues = await page.evaluate(() => {
    const art = document.querySelector('[data-slot="theme-pet"]')!.getBoundingClientRect();
    const found: string[] = [];
    for (const element of document.querySelectorAll(
      'h1, main p, main strong, main button, main a',
    )) {
      const box = element.getBoundingClientRect();
      const label = element.textContent!.trim();
      if (
        box.left < art.right - 1 &&
        box.right > art.left + 1 &&
        box.top < art.bottom - 1 &&
        box.bottom > art.top + 1
      )
        found.push(`art covers "${label}"`);
      if (box.left < 0 || box.right > innerWidth) found.push(`"${label}" leaves the screen`);
      if (element.matches('button, a') && box.height < 44) found.push(`"${label}" is too low`);
    }
    if (document.documentElement.scrollWidth > innerWidth) found.push('scrolls sideways');
    return found;
  });
  expect(issues, name).toEqual([]);
  const folder = process.env.INVITE_SHOTS_DIR;
  if (folder === undefined) return;
  mkdirSync(folder, { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(folder, `${name}.png`) });
}

test('Given an invite link, When it is opened, Then nothing is used until the guest comes in, and it works once', async ({
  page,
}) => {
  const invite = await fakeInvite(page);
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await page.goto(LINK);
    await expect(title(page, LIVE)).toBeFocused({ timeout: 30_000 });
    await expect(page.getByText(`Invite for ${GUEST}`)).toBeVisible();
    await expect(page.getByText('Works once. Expires on Dec 31.')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
    await expectSoundLayout(page, `live-${viewport.width}`);
  }
  expect(new Set(invite.actions)).toEqual(new Set(['peek']));

  // An empty device has nothing to choose, so the guest goes straight to setup.
  // The invite stays on screen while setup loads: no empty shell, and the used link is not "gone".
  await page.evaluate((gone) => {
    const seen = new Set<string>();
    Object.assign(window, { inviteScreens: seen });
    const sample = () => {
      const heading = document.querySelector('h1')?.textContent;
      if (heading === gone) seen.add('gone');
      if (heading === undefined) seen.add('empty');
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, DEAD);
  await page.getByRole('button', { name: 'Come in' }).click();
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Get started', exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => [
      ...(window as unknown as { inviteScreens: Set<string> }).inviteScreens,
    ]),
  ).toEqual([]);
  expect(invite.actions.filter((action) => action === 'redeem')).toHaveLength(1);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(TOKEN);
  await finishOnboarding(page);

  // Signed in already: the link is not even looked at.
  const before = invite.actions.length;
  await waitForPingQuiet(page);
  await page.goto(LINK);
  await expect(page).toHaveURL(/\/discover/, { timeout: 30_000 });
  expect(invite.actions.slice(before)).not.toContain('redeem');
});

test('Given a dead link, Then the page says so at every width and offers sign-in', async ({
  page,
}) => {
  const invite = await fakeInvite(page);
  invite.state = 'gone';
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await page.goto(LINK);
    await expect(title(page, DEAD)).toBeFocused({ timeout: 30_000 });
    await expectSoundLayout(page, `dead-${viewport.width}`);
  }
  await page.getByRole('link', { name: 'Sign in with my email' }).click();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
});

test('Given the server is down, Then the link is not called dead, and a used one is', async ({
  page,
}) => {
  const invite = await fakeInvite(page);
  invite.state = 'down';
  await page.goto(LINK);
  await expect(title(page, 'Your invite did not open')).toBeVisible({ timeout: 30_000 });
  await expectSoundLayout(page, 'unavailable');
  invite.state = 'open';
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(title(page, LIVE)).toBeVisible();

  invite.state = 'down';
  await page.getByRole('button', { name: 'Come in' }).click();
  await expect(page.getByRole('alert')).toContainText('That did not work.');
  await expectSoundLayout(page, 'failed');

  // Someone else used it in the meantime.
  invite.state = 'gone';
  await page.getByRole('button', { name: 'Come in' }).click();
  await expect(title(page, DEAD)).toBeVisible();
});

test('Given a device with a library, Then coming in asks first, and in Spanish', async ({
  page,
  quickOnboarding,
}) => {
  const invite = await fakeInvite(page);
  await switchToSpanish(page);
  await waitForPingQuiet(page);
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
  await expect(page).toHaveURL(/signIn=true/, { timeout: 30_000 });
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.goto(LINK);
    await page.reload();
    await expect(title(page, 'Te han invitado a MangaVerse')).toBeVisible({ timeout: 30_000 });
    await expectSoundLayout(page, `live-es-${viewport.width}`);
  }
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(title(page, 'Este enlace ya no sirve')).toBeVisible();
  await expectSoundLayout(page, 'dead-es-3840');
  expect(invite.state).toBe('gone');
});

test.describe('on a slow start', () => {
  test.use({ serviceWorkers: 'block' });

  test('Given a reader who is signed in, When they open an invite, Then they can never use it up', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    const invite = await fakeInvite(page);
    await waitForPingQuiet(page);
    await page.addInitScript(() => {
      const sample = () => {
        for (const button of document.querySelectorAll('button'))
          if (button.textContent === 'Come in' && !button.disabled) window.inviteOffered = true;
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    let held = 0;
    await page.route(/\/assets\/discover\.lazy-[^/]+\.js$/, async (route) => {
      held += 1;
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      await route.continue();
    });
    await page.goto(LINK);
    await expect(page).toHaveURL(/\/discover/, { timeout: 30_000 });
    await expect(title(page, 'Discover')).toBeVisible({ timeout: 30_000 });
    expect(held).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.inviteOffered)).toBeUndefined();
    expect(invite.actions).not.toContain('redeem');
  });
});
