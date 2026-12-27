import { readFileSync } from 'node:fs';

import { expect, type Locator, type Page } from '@playwright/test';

import { test } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

const RICH_MANIFEST_URL = 'https://manifest.audit.test/rich.json';

const richManifest = {
  id: 'audit-rich',
  name: 'Audit Rich Provider',
  version: '1.0.0',
  source: {
    // Deliberately long: at 390 px the preview must wrap it and scroll, not widen the dialog.
    url: `https://cdn.audit.test/${'very-long-source-segment/'.repeat(10)}provider`,
    publisher: 'Audit Studio',
  },
  compatibility: { platforms: ['web'] },
  capabilities: { 'discovery.search': true, 'metadata.details': true, 'metadata.chapters': true },
  // Only the reviewed local permissions: the install policy refuses any other grant
  // before the preview renders, and this fixture exercises preview layout, not scopes.
  permissions: ['network.http', 'storage.local'],
  languages: ['en', 'ja'],
  contentFlags: { nsfw: true, suggestive: true, violence: true },
};

async function openManifestPreview(
  page: Page,
  manifest: unknown,
  manifestUrl: string,
): Promise<Locator> {
  await page.route('https://manifest.audit.test/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(manifest),
    }),
  );

  await page.goto('/extensions?install=1');
  const dialog = page.getByRole('dialog', { name: 'Install provider' });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByLabel('Manifest URL').fill(manifestUrl);
  await dialog.getByRole('button', { name: 'Review manifest' }).click();
  await expect(dialog.getByText('Mature content')).toBeVisible({ timeout: 20_000 });
  return dialog;
}

async function openRichPreview(page: Page): Promise<Locator> {
  return openManifestPreview(page, richManifest, RICH_MANIFEST_URL);
}

async function expectInsideViewport(locator: Locator, page: Page) {
  const box = await locator.boundingBox();
  const viewport = page.viewportSize();
  expect(box).not.toBeNull();
  expect(viewport).not.toBeNull();
  if (box === null || viewport === null) return;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
}

test.describe('install preview bounds at 390x844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('Given a rich mobile manifest, Then the dialog fits the viewport, scrolls internally, and keeps Cancel reachable', async ({
    page,
    quickOnboarding,
  }) => {
    const dialog = await openRichPreview(page);

    await expect(dialog.getByText('Audit Studio')).toBeVisible();
    await expect(dialog.getByText('NSFW', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Yes', { exact: true })).toHaveCount(3);

    await expectInsideViewport(dialog, page);
    await expectInsideViewport(dialog.getByRole('heading', { name: 'Install provider' }), page);
    const cancel = dialog.getByRole('button', { name: 'Cancel' });
    await expect(cancel).toBeVisible();
    await expectInsideViewport(cancel, page);

    const body = dialog.getByTestId('install-provider-body');
    const before = await body.evaluate((element) => ({
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    }));
    expect(before.scrollHeight).toBeGreaterThan(before.clientHeight);

    await body.evaluate((element) => element.scrollTo(0, element.scrollHeight));
    await expect(cancel).toBeVisible();
    await expectInsideViewport(cancel, page);
  });
});

test.describe('install preview bounds on desktop', () => {
  test.use({ viewport: { width: 1280, height: 1024 } });

  test('Given a rich manifest, Then publisher and flags are shown and the dialog stays in the viewport', async ({
    page,
    quickOnboarding,
  }) => {
    const dialog = await openRichPreview(page);

    await expectInsideViewport(dialog, page);
    await expect(dialog.getByRole('heading', { name: 'Install provider' })).toBeVisible();
    await expect(dialog.getByText('Audit Studio')).toBeVisible();
    await expect(dialog.getByText('Yes', { exact: true })).toHaveCount(3);
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Confirm install' })).toBeVisible();
  });
});

test.describe('shared dialog spacing', () => {
  test('Given the install dialog, Then header, body, and footer keep the shared gap', async ({
    page,
    quickOnboarding,
  }) => {
    const dialog = await openRichPreview(page);
    const surface = dialog
      .getByRole('heading', { name: 'Install provider' })
      .locator('xpath=../..');
    const header = dialog.getByRole('heading', { name: 'Install provider' }).locator('..');
    const body = dialog.getByTestId('install-provider-body');
    const footer = dialog.getByRole('button', { name: 'Cancel' }).locator('..');

    expect(await surface.evaluate((element) => getComputedStyle(element).rowGap)).toBe('16px');

    const [headerBox, bodyBox, footerBox] = await Promise.all([
      header.boundingBox(),
      body.boundingBox(),
      footer.boundingBox(),
    ]);
    expect(headerBox).not.toBeNull();
    expect(bodyBox).not.toBeNull();
    expect(footerBox).not.toBeNull();
    if (headerBox === null || bodyBox === null || footerBox === null) return;
    expect(bodyBox.y - (headerBox.y + headerBox.height)).toBeGreaterThanOrEqual(15);
    expect(footerBox.y - (bodyBox.y + bodyBox.height)).toBeGreaterThanOrEqual(15);
  });

  test('Given the restore confirmation, Then it opens with the shared header, body, and footer gap', async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/backup');
    const exportButton = page.getByRole('button', { name: 'Create backup', exact: true }).last();
    await expect(exportButton).toBeEnabled({ timeout: 20_000 });

    const downloadPromise = page.waitForEvent('download');
    await exportButton.click();
    const download = await downloadPromise;
    const backupPath = await download.path();
    expect(backupPath).not.toBeNull();

    // The download lands at an extensionless temp path with no MIME type; the
    // backup FileInput enforces accept="application/json,.json", so upload the
    // bytes under a JSON name instead of the temp path (which it would reject).
    await page.locator('input[type="file"]').setInputFiles({
      name: 'backup.json',
      mimeType: 'application/json',
      buffer: readFileSync(backupPath!),
    });
    await expect(page.getByRole('button', { name: /^Restore \d+ titles?$/ })).toBeEnabled({
      timeout: 20_000,
    });
    await page.getByRole('button', { name: /^Restore \d+ titles?$/ }).click();

    // DESIGN.md §7.4: a destructive confirmation is an alertdialog that opens on Cancel.
    const dialog = page.getByRole('alertdialog', { name: 'Replace local data?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    const surface = dialog
      .getByRole('heading', { name: 'Replace local data?' })
      .locator('xpath=../..');
    expect(await surface.evaluate((element) => getComputedStyle(element).rowGap)).toBe('16px');
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: /^Restore \d+ titles?$/ })).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  });
});

test('Given a provider detail, When Uninstall is pressed and cancelled, Then the provider survives until confirmation', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/extensions/mangadex');
  await expect(page.getByRole('region', { name: 'Provider details' })).toBeVisible({
    timeout: 20_000,
  });

  const uninstallButton = page.getByRole('button', { name: 'Uninstall', exact: true });
  await uninstallButton.click();
  const dialog = page.getByRole('alertdialog', { name: 'Uninstall MangaDex?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('removes the provider record and its saved settings');
  await expect(dialog).toContainText('library, manga entries, and reading progress stay');
  await expect(dialog).toContainText('will not be installed again after a restart or app update');
  await expect(dialog).toContainText('Only clearing the app’s local data restores it');
  await expect(page).toHaveURL(/\/extensions\/mangadex/);
  // DESIGN.md §7.4: no close button, and an outside press never dismisses the decision.
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0);
  await page.mouse.click(8, 8);
  await expect(dialog).toBeVisible();

  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('region', { name: 'Provider details' })).toBeVisible();
  await expect(page).toHaveURL(/\/extensions\/mangadex/);

  await uninstallButton.click();
  await page.getByRole('button', { name: 'Uninstall provider' }).click();
  await page.waitForURL((url) => url.pathname === '/extensions', { timeout: 20_000 });
  const installed = page.getByRole('link', { name: /^MangaDex, .*, Installed(?:,|$)/ });
  const available = page.getByRole('link', { name: /^MangaDex, .*, Not installed(?:,|$)/ });
  await expect(page.getByRole('heading', { level: 1, name: 'Store', exact: true })).toBeVisible();
  await expect(installed).toHaveCount(0);
  await expect(available).toBeVisible();

  // A restart re-runs the bundled seed; recorded uninstall intent keeps MangaDex uninstalled.
  await page.goto('/extensions?view=list');
  await page.reload();
  await expect(page.locator('[data-store-state]')).toBeVisible({ timeout: 20_000 });
  await expect(installed).toHaveCount(0);
  await expect(available).toBeVisible();
});
