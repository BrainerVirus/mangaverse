import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron, expect, test, type ElectronApplication } from '@playwright/test';
import { openNativeDatabase } from '@app/db/host';
import { upsertAppSetting } from '@app/db';

const desktopRoot = fileURLToPath(new URL('..', import.meta.url));
const electronPath: unknown = createRequire(import.meta.url)('electron');
const CUSTOM_URL = 'https://resolver.invalid/dns-query';
const SETTINGS_URL = 'app://app/settings/app';
const FALLBACK = /using system DNS for this session/;

async function seedProfile(profile: string) {
  const native = openNativeDatabase(join(profile, 'mangaverse.sqlite'));
  const now = new Date().toISOString();
  await upsertAppSetting(native.db, 'onboarding', {
    status: 'completed',
    currentStep: 'provider',
    completedSteps: ['welcome', 'theme', 'reading', 'preferences', 'provider'],
    startedAt: now,
    completedAt: now,
  });
  native.close();
}

async function launch(
  profile: string,
  browserFlags: readonly string[] = [],
): Promise<ElectronApplication> {
  if (typeof electronPath !== 'string') throw new Error('Electron executable path unavailable.');
  const env = { ...process.env };
  delete env.VITE_DEV_SERVER_URL;
  delete env.MANGAVERSE_E2E_PROVIDER_FIXTURE;
  return _electron.launch({
    executablePath: electronPath,
    args: [desktopRoot, `--user-data-dir=${profile}`, ...browserFlags],
    env,
  });
}

test('Given an unreachable custom resolver, When saved and relaunched, Then the preference persists and system fallback is reported both times', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'mangaverse-dns-'));
  let app: ElectronApplication | undefined;
  try {
    await seedProfile(profile);
    app = await launch(profile);
    const page = await app.firstWindow();
    await page.goto(SETTINGS_URL);
    const select = page.getByRole('combobox', { name: 'DNS resolver' });
    await expect(select).toHaveText('System default');
    await select.click();
    await expect(page.getByRole('option', { name: 'Cloudflare' })).toBeVisible();
    await expect(page.getByRole('option', { name: 'Google' })).toBeVisible();
    await expect(page.getByRole('option', { name: 'Quad9' })).toBeVisible();
    await page.getByRole('option', { name: 'Custom' }).click();
    // What the choice costs shows once it is no longer the system's own.
    await expect(page.getByText(/including parental controls and corporate DNS/)).toBeVisible();
    await expect(page.getByText(/IP-level or SNI blocks/)).toBeVisible();

    const url = page.getByLabel('Custom DNS-over-HTTPS URL');
    const apply = page.getByRole('button', { name: 'Apply DNS resolver' });
    await url.fill('http://resolver.invalid/dns-query');
    await expect(url).toHaveAttribute('aria-invalid', 'true');
    await expect(apply).toBeDisabled();
    await url.fill(CUSTOM_URL);
    await apply.click();
    await expect(page.locator('output').filter({ hasText: FALLBACK })).toBeVisible();
    await app.close();

    app = await launch(profile);
    const reopened = await app.firstWindow();
    await reopened.goto(SETTINGS_URL);
    await expect(reopened.getByRole('combobox', { name: 'DNS resolver' })).toHaveText('Custom');
    await expect(reopened.getByLabel('Custom DNS-over-HTTPS URL')).toHaveValue(CUSTOM_URL);
    await expect(reopened.locator('output').filter({ hasText: FALLBACK })).toBeVisible();
    await reopened.screenshot({ path: test.info().outputPath('dns-system-fallback.png') });

    await reopened.getByRole('combobox', { name: 'DNS resolver' }).click();
    await reopened.getByRole('option', { name: 'System default' }).click();
    await reopened.getByRole('button', { name: 'Apply DNS resolver' }).click();
    await expect(reopened.getByText('Active DNS resolver: System default.')).toBeVisible();
    await expect(reopened.locator('output').filter({ hasText: FALLBACK })).toHaveCount(0);
  } finally {
    await app?.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test('Given a source DNS failure, When the user explicitly tries Cloudflare and the lookup still fails, Then Search reports the revert and Discover offers the same recovery', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'mangaverse-dns-trial-'));
  let app: ElectronApplication | undefined;
  try {
    await seedProfile(profile);
    app = await launch(profile, [
      '--host-resolver-rules=MAP api.mangadex.org ~NOTFOUND, MAP cloudflare-dns.com ~NOTFOUND',
    ]);
    const page = await app.firstWindow();
    await page.goto('app://app/search');
    await page.getByRole('searchbox', { name: 'Search manga' }).fill('test title');
    const suggestion = page.getByRole('button', { name: 'Try Cloudflare DNS' });
    await expect(suggestion).toBeVisible();
    await suggestion.click();
    await expect(page.getByText(/Cloudflare could not resolve the shop/)).toBeVisible();

    await page.goto('app://app/discover');
    await expect(suggestion).toBeVisible();

    await page.goto(SETTINGS_URL);
    await expect(page.getByRole('combobox', { name: 'DNS resolver' })).toHaveText('System default');
    await expect(page.getByText('Active DNS resolver: System default.')).toBeVisible();
  } finally {
    await app?.close();
    await rm(profile, { recursive: true, force: true });
  }
});
