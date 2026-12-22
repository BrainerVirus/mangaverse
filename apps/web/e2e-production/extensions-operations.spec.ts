import { readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';

import { switchToSpanish, test } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

const MANIFEST_URL = 'https://manifest.audit.test/ops.json';

const baseManifest = {
  id: 'ops-audit',
  name: 'Ops Audit Provider',
  version: '1.0.0',
  source: { url: 'https://cdn.audit.test/ops' },
  compatibility: { platforms: ['web'] },
  capabilities: { 'discovery.search': true, 'metadata.details': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

async function installProvider(page: Page): Promise<void> {
  await page.goto('/extensions?install=1');
  const dialog = page.getByRole('dialog', { name: 'Install provider' });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByLabel('Manifest URL').fill(MANIFEST_URL);
  await dialog.getByRole('button', { name: 'Review manifest' }).click();
  await expect(dialog.getByText('Ops Audit Provider')).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Confirm install' }).click();
  await expect(dialog).not.toBeVisible({ timeout: 20_000 });

  await page.goto('/extensions');
  const nav = page.getByRole('navigation', { name: 'Installed providers' });
  await expect(nav.getByRole('button', { name: /Ops Audit Provider/ })).toBeVisible({
    timeout: 20_000,
  });
  await nav.getByRole('button', { name: /Ops Audit Provider/ }).click();
  await expect(page.getByRole('region', { name: 'Provider details' })).toBeVisible({
    timeout: 20_000,
  });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function runOperationsFlow(page: Page, remote: Record<string, unknown>) {
  await page.route('https://manifest.audit.test/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(remote),
    }),
  );

  await installProvider(page);

  // Health: the custom provider has no runtime binding, so the structural check
  // fails visibly with a reason instead of silently succeeding.
  await page.getByRole('button', { name: 'Run health check' }).click();
  const health = page.getByRole('status', { name: 'Health check results' });
  await expect(health).toBeVisible({ timeout: 20_000 });
  await expect(health).toContainText('Runtime binding');
  await expect(health).toContainText('No runtime binding is registered.');
  await expect(page.getByText(/Last check:/)).toBeVisible();

  // Update check: same version first, then the remote manifest moves to 2.0.0.
  const detail = page.getByRole('region', { name: 'Provider details' });
  await detail.getByRole('button', { name: 'Check for updates' }).click();
  await expect(
    detail.getByRole('status').filter({ hasText: 'Provider is up to date at v1.0.0.' }),
  ).toBeVisible({ timeout: 20_000 });

  remote.version = '2.0.0';
  await detail.getByRole('button', { name: 'Check for updates' }).click();
  await expect(
    detail.getByRole('status').filter({ hasText: 'Update available: v2.0.0.' }),
  ).toBeVisible({ timeout: 20_000 });
  await detail.getByRole('button', { name: 'Update to v2.0.0' }).click();
  const confirm = page.getByRole('dialog', { name: 'Update Ops Audit Provider to v2.0.0?' });
  await expect(confirm).toContainText('Enabled state and saved settings stay as they are.');
  await confirm.getByRole('button', { name: 'Update provider' }).click();
  await expect(confirm).not.toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('v2.0.0 · ops-audit')).toBeVisible({ timeout: 20_000 });

  // Activity: the health failure is an error entry; filter, then export it.
  await page.getByLabel('Filter activity by level').click();
  await page.getByRole('option', { name: 'Errors' }).click();
  await expect(page.getByText('extensions.health.broken')).toBeVisible({ timeout: 20_000 });

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export activity' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('ops-audit-activity.json');
  const downloadPath = await download.path();
  const exported = JSON.parse(readFileSync(downloadPath, 'utf8')) as {
    providerId: string;
    exportedAt: string;
    level: string;
    logs: Array<Record<string, unknown>>;
  };
  expect(exported.providerId).toBe('ops-audit');
  expect(exported.level).toBe('error');
  expect(Number.isNaN(Date.parse(exported.exportedAt))).toBe(false);
  expect(exported.logs.length).toBeGreaterThan(0);
  expect(exported.logs.some((log) => log.code === 'extensions.health.broken')).toBe(true);
  for (const log of exported.logs) {
    expect(Object.keys(log).sort()).toEqual([
      'code',
      'createdAt',
      'details',
      'id',
      'level',
      'message',
      'providerId',
    ]);
    const message = String(log.message);
    expect(message).not.toMatch(/Bearer\s+(?!\[redacted\])/);
    expect(message).not.toMatch(/(?:token|api[_-]?key|secret|password)=/i);
    expect(message).not.toMatch(/https?:\/\/[^\s]*\?/);
  }

  await page.getByLabel('Filter activity by level').click();
  await page.getByRole('option', { name: 'All levels' }).click();
  await page.getByRole('button', { name: 'Clear activity' }).click();
  await expect(page.getByText('No activity recorded for this provider.')).toBeVisible({
    timeout: 20_000,
  });

  await expectNoHorizontalOverflow(page);
}

test.describe('provider operations at 390x844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('Given an installed provider at mobile width, Then health, update and activity flows work', async ({
    page,
    quickOnboarding,
  }) => {
    await runOperationsFlow(page, { ...baseManifest });
  });
});

test.describe('provider operations at 1440x900', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Given an installed provider at desktop width, Then health, update and activity flows work', async ({
    page,
    quickOnboarding,
  }) => {
    await runOperationsFlow(page, { ...baseManifest });
  });
});

test.describe('unverified provider lifecycle at 1440x900', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Given an unsigned provider, Then it is held by default; Keep lifts it, a hold returns it to held and Keep works again, all across reload', async ({
    page,
    quickOnboarding,
  }) => {
    await page.route('https://manifest.audit.test/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify(baseManifest),
      }),
    );
    await installProvider(page);

    const nav = page.getByRole('navigation', { name: 'Installed providers' });
    const row = nav.getByRole('listitem').filter({ hasText: 'Ops Audit Provider' });
    const notice = page.getByTestId('provider-trust-notice');

    // S15 cutover (proposal §6 step 5): an unsigned row is non-runnable until the user chooses.
    await expect(notice).toContainText('Unsigned provider on hold', { timeout: 20_000 });
    await expect(row.getByTestId('provider-trust-badge')).toHaveText('On hold');
    await expect(notice.getByRole('button', { name: 'Put on hold' })).toHaveCount(0);
    // A code manifest has no recipe to re-verify, so reinstall is not offered.
    await expect(
      notice.getByRole('button', { name: 'Reinstall from a signed source' }),
    ).toHaveCount(0);

    await notice.getByRole('button', { name: 'Keep as is' }).click();
    await expect(notice).toContainText('Kept as unverified', { timeout: 20_000 });
    await expect(row.getByTestId('provider-trust-badge')).toHaveText('Unverified');

    await notice.getByRole('button', { name: 'Put on hold' }).click();
    const dialog = page.getByRole('dialog', { name: 'Put Ops Audit Provider on hold?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Put on hold' }).click();
    await expect(notice).toContainText('Provider on hold', { timeout: 20_000 });

    await page.reload();
    await expect(page.getByTestId('provider-trust-notice')).toContainText('Provider on hold', {
      timeout: 20_000,
    });
    await expect(row.getByTestId('provider-trust-badge')).toHaveText('On hold');

    await page
      .getByTestId('provider-trust-notice')
      .getByRole('button', { name: 'Keep as is' })
      .click();
    await expect(page.getByTestId('provider-trust-notice')).toContainText('Kept as unverified', {
      timeout: 20_000,
    });
    await page.reload();
    await expect(page.getByTestId('provider-trust-notice')).toContainText('Kept as unverified', {
      timeout: 20_000,
    });
    await expectNoHorizontalOverflow(page);
  });
});

test('Given minimum app versions, Then the served build accepts its own version and refuses the next', async ({
  page,
  quickOnboarding,
}) => {
  // The release version vite.config.ts bakes into the web build.
  const { version } = JSON.parse(
    readFileSync(new URL('../../desktop/package.json', import.meta.url), 'utf8'),
  ) as { version: string };
  const [major, minor, patch] = version.split('-')[0]!.split('.').map(Number);
  let minAppVersion = `${major}.${minor}.${patch! + 1}`;
  await page.route('https://manifest.audit.test/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({
        ...baseManifest,
        compatibility: { platforms: ['web'], minAppVersion },
      }),
    }),
  );

  await page.goto('/extensions?install=1');
  const dialog = page.getByRole('dialog', { name: 'Install provider' });
  await dialog.getByLabel('Manifest URL').fill(MANIFEST_URL);
  await dialog.getByRole('button', { name: 'Review manifest' }).click();
  await expect(
    dialog.getByText(`App version ${version} is below required minimum ${minAppVersion}.`),
  ).toBeVisible({ timeout: 20_000 });

  minAppVersion = `${major}.${minor}.${patch}`;
  await installProvider(page);
});

test('Given Spanish, When a provider is installed and operated, Then extension copy renders from the Spanish catalog', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToSpanish(page);
  const remote = { ...baseManifest };
  await page.route('https://manifest.audit.test/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(remote),
    }),
  );

  await page.goto('/extensions?install=1');
  const dialog = page.getByRole('dialog', { name: 'Instalar proveedor' });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await expect(dialog).toContainText(
    'Introduce una URL de manifiesto para revisar capacidades, permisos y marcadores de contenido antes de instalar.',
  );
  await dialog.getByLabel('URL del manifiesto').fill(MANIFEST_URL);
  await dialog.getByRole('button', { name: 'Revisar manifiesto' }).click();
  await expect(dialog.getByText('Ops Audit Provider')).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText('Versión')).toBeVisible();
  await expect(
    dialog.getByTestId('install-provider-body').getByText('Marcadores de contenido'),
  ).toBeVisible();
  await expect(dialog.getByTestId('install-provider-body').getByText('Sugerente')).toBeVisible();
  await expect(
    dialog.getByTestId('install-provider-body').getByText('Sin acceso a la red'),
  ).toBeVisible();
  await expect(dialog.getByTestId('install-signature')).toHaveText(
    'Sin verificar (no proporcionada)',
  );
  await dialog.getByRole('button', { name: 'Confirmar instalación' }).click();
  await expect(dialog).not.toBeVisible({ timeout: 20_000 });

  await page.goto('/extensions');
  const nav = page.getByRole('navigation', { name: 'Proveedores instalados' });
  await expect(nav.getByRole('button', { name: /Ops Audit Provider/ })).toBeVisible({
    timeout: 20_000,
  });
  await nav.getByRole('button', { name: /Ops Audit Provider/ }).click();
  const region = page.getByRole('region', { name: 'Detalles del proveedor' });
  await expect(region).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Desactivar proveedor' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Volver a extensiones' })).toBeVisible();

  // Health check: Spanish status labels, check statuses and last-check line.
  await page.getByRole('button', { name: 'Ejecutar comprobación de estado' }).click();
  const health = page.getByRole('status', { name: 'Resultados de la comprobación de estado' });
  await expect(health).toBeVisible({ timeout: 20_000 });
  await expect(health).toContainText('General');
  await expect(health).toContainText('roto');
  await expect(health).toContainText('fallido');
  await expect(health).toContainText('Enlace de ejecución');
  await expect(health).toContainText('No hay ningún enlace de ejecución registrado.');
  await expect(page.getByText(/Última comprobación:/)).toBeVisible();

  // Update check: Spanish status copy and confirmation dialog.
  await region.getByRole('button', { name: 'Buscar actualizaciones' }).click();
  await expect(
    region.getByRole('status').filter({ hasText: 'El proveedor está actualizado en v1.0.0.' }),
  ).toBeVisible({ timeout: 20_000 });
  remote.version = '2.0.0';
  await region.getByRole('button', { name: 'Buscar actualizaciones' }).click();
  await expect(
    region.getByRole('status').filter({ hasText: 'Actualización disponible: v2.0.0.' }),
  ).toBeVisible({ timeout: 20_000 });
  await region.getByRole('button', { name: 'Actualizar a v2.0.0' }).click();
  const confirm = page.getByRole('dialog', {
    name: '¿Actualizar Ops Audit Provider a v2.0.0?',
  });
  await expect(confirm).toContainText(
    'El estado activado y los ajustes guardados se mantienen tal cual.',
  );
  await confirm.getByRole('button', { name: 'Actualizar proveedor' }).click();
  await expect(confirm).not.toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('v2.0.0 · ops-audit')).toBeVisible({ timeout: 20_000 });

  // Activity: Spanish filter, level labels and empty state.
  await page.getByLabel('Filtrar actividad por nivel').click();
  await page.getByRole('option', { name: 'Errores' }).click();
  await expect(page.getByText('extensions.health.broken')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Comprobación de estado: \d+ correctas/)).toBeVisible({
    timeout: 20_000,
  });
  await page.getByLabel('Filtrar actividad por nivel').click();
  await page.getByRole('option', { name: 'Todos los niveles' }).click();
  await page.getByRole('button', { name: 'Limpiar actividad' }).click();
  await expect(page.getByText('No hay actividad registrada para este proveedor.')).toBeVisible({
    timeout: 20_000,
  });
});
