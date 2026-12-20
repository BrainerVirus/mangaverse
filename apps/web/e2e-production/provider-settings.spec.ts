import { expect } from '@playwright/test';

import { switchToSpanish, test } from './helpers.js';
import { mangaDexRequest } from './mangadex-route.js';

test.describe.configure({ timeout: 90_000 });

test('Given provider settings, When saved and reloaded, Then they persist and reach provider calls', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/extensions');
  const providerRow = page
    .getByRole('navigation', { name: 'Installed providers' })
    .getByRole('button', { name: /MangaDex/ });
  await expect(providerRow).toBeVisible({ timeout: 20_000 });
  await providerRow.click();
  await expect(page.getByRole('region', { name: 'Provider details' })).toBeVisible({
    timeout: 20_000,
  });

  // The override starts as `inherit`, so the list only exists after an explicit scope.
  await page.getByRole('combobox', { name: 'Content languages' }).click();
  await page.getByRole('option', { name: 'Selected languages' }).click();
  const languages = page.getByRole('textbox', { name: 'Selected languages' });
  await languages.fill('ja, en');
  await page.getByRole('switch', { name: 'Allow mature content' }).click();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible({ timeout: 20_000 });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('region', { name: 'Provider details' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole('combobox', { name: 'Content languages' })).toContainText(
    'Selected languages',
  );
  await expect(page.getByRole('textbox', { name: 'Selected languages' })).toHaveValue('ja, en');
  await expect(page.getByRole('switch', { name: 'Allow mature content' })).toHaveAttribute(
    'aria-checked',
    'true',
  );

  const providerRequests: string[] = [];
  page.on('request', (request) => {
    const url = mangaDexRequest(request);
    if (url?.includes('api.mangadex.org/manga?')) providerRequests.push(url);
  });

  await page.goto('/search');
  await page.getByLabel('Search manga').fill('dandadan');
  await expect.poll(() => providerRequests.length, { timeout: 20_000 }).toBeGreaterThan(0);
  const params = new URL(providerRequests[0]!).searchParams;
  expect(params.getAll('availableTranslatedLanguage[]')).toContain('ja');
  // App explicit-content is off by default, so the provider's NSFW setting stays gated.
  expect(params.getAll('contentRating[]')).not.toContain('erotica');
});

test('Given Spanish, When provider settings validation fails, Then the catalog copy is shown', async ({
  page,
  quickOnboarding,
}) => {
  await switchToSpanish(page);
  await page.goto('/extensions');
  const providerRow = page
    .getByRole('navigation', { name: 'Proveedores instalados' })
    .getByRole('button', { name: /MangaDex/ });
  await expect(providerRow).toBeVisible({ timeout: 20_000 });
  await providerRow.click();
  await expect(page.getByRole('region', { name: 'Detalles del proveedor' })).toBeVisible({
    timeout: 20_000,
  });

  await page.getByRole('combobox', { name: 'Idiomas de contenido' }).click();
  await page.getByRole('option', { name: 'Idiomas seleccionados' }).click();
  await page.getByRole('button', { name: 'Guardar ajustes' }).click();
  await expect(
    page.getByText(
      'Introduce al menos un idioma para una lista de idiomas o elige otra opción de idioma.',
    ),
  ).toBeVisible();
});

test('Given Spanish and a rate limit above the maximum, When settings are saved, Then the coded core error is localized', async ({
  page,
  quickOnboarding,
}) => {
  await switchToSpanish(page);
  await page.goto('/extensions');
  const providerRow = page
    .getByRole('navigation', { name: 'Proveedores instalados' })
    .getByRole('button', { name: /MangaDex/ });
  await expect(providerRow).toBeVisible({ timeout: 20_000 });
  await providerRow.click();
  await expect(page.getByRole('region', { name: 'Detalles del proveedor' })).toBeVisible({
    timeout: 20_000,
  });

  await page.getByLabel('Límite de solicitudes (peticiones por minuto)').fill('10001');
  await page.getByRole('button', { name: 'Guardar ajustes' }).click();
  await expect(page.getByText('El límite de peticiones debe ser como máximo 10000.')).toBeVisible();
  await expect(page.getByText('rateLimitOverrideRpm must be at most 10000.')).toHaveCount(0);
});

test('Given provider settings with a no-match language override, Then the inline preview warns before save, save still succeeds, and the available-languages fix clears it', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/extensions');
  const providerRow = page
    .getByRole('navigation', { name: 'Installed providers' })
    .getByRole('button', { name: /MangaDex/ });
  await expect(providerRow).toBeVisible({ timeout: 20_000 });
  await providerRow.click();
  await expect(page.getByRole('region', { name: 'Provider details' })).toBeVisible({
    timeout: 20_000,
  });

  await page.getByRole('combobox', { name: 'Content languages' }).click();
  await page.getByRole('option', { name: 'Selected languages' }).click();
  const languages = page.getByRole('textbox', { name: 'Selected languages' });
  await languages.fill('haw');
  const notice = page.getByTestId('provider-content-no-match');
  await expect(notice).toBeVisible({ timeout: 20_000 });
  await expect(notice).toContainText('No content matches your language selection');
  await expect(notice).toContainText('MangaDex offers:');
  await expect(notice).toContainText('en, ja');
  await expect(notice).toContainText('Your other settings can still be saved.');
  await expect(languages).toBeFocused();

  // Saving is not blocked: the explicit no-match is stored and the preview warns again after reload.
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible({ timeout: 20_000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('region', { name: 'Provider details' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole('textbox', { name: 'Selected languages' })).toHaveValue('haw');
  await expect(page.getByTestId('provider-content-no-match')).toBeVisible({ timeout: 20_000 });

  // The fix action fills the declared choices and clears the no-match preview.
  await page.getByRole('button', { name: 'Use available languages' }).click();
  await expect(page.getByTestId('provider-content-no-match')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Selected languages' })).toHaveValue(/en/);
});

test('Given a registry document, When previewed and imported, Then it is listed and installs no provider', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/extensions');
  await page.getByRole('button', { name: 'Add source' }).click();
  await page.getByRole('menuitem', { name: 'Import a registry' }).click();

  const dialog = page.getByRole('dialog', { name: 'Import registry or extensions' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Registry or extension JSON').fill(
    JSON.stringify({
      name: 'Audit Registry',
      registryUrl: 'https://registry.audit.test/index.json',
      entries: [
        { name: 'Audit Provider', manifestUrl: 'https://manifest.audit.test/provider.json' },
        { name: 'Broken entry' },
      ],
    }),
  );
  await dialog.getByRole('button', { name: 'Preview' }).click();

  const preview = dialog.getByTestId('registry-import-preview');
  await expect(preview).toContainText('Audit Registry');
  await expect(preview).toContainText('Audit Provider');
  await expect(preview).toContainText('Entry 1 is missing a manifest URL.');
  await expect(preview).toContainText('adds no provider entries');

  await dialog.getByRole('button', { name: 'Import registry' }).click();
  await expect(dialog).not.toBeVisible();

  const registries = page.getByRole('region', { name: 'Imported registries' });
  await expect(registries).toContainText('Audit Registry');
  await expect(registries).toContainText('https://registry.audit.test/index.json');
});

test('Given Spanish, When a registry document is previewed and imported, Then registry copy renders from the Spanish catalog', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToSpanish(page);
  await page.goto('/extensions');
  await expect(page.getByRole('region', { name: 'Extensiones' })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole('button', { name: 'Añadir fuente' }).click();
  await page.getByRole('menuitem', { name: 'Importar un registro' }).click();

  const dialog = page.getByRole('dialog', { name: 'Importar registro o extensiones' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cerrar' })).toBeVisible();
  await expect(dialog).toContainText('Todo se previsualiza antes de guardar nada');
  await dialog.getByLabel('JSON de registro o extensiones').fill(
    JSON.stringify({
      name: 'Audit Registry',
      registryUrl: 'https://registry.audit.test/index.json',
      entries: [
        { name: 'Audit Provider', manifestUrl: 'https://manifest.audit.test/provider.json' },
        { name: 'Broken entry' },
      ],
    }),
  );
  await dialog.getByRole('button', { name: 'Vista previa' }).click();

  const preview = dialog.getByTestId('registry-import-preview');
  await expect(preview).toContainText('Audit Registry');
  await expect(preview).toContainText('Audit Provider');
  await expect(preview).toContainText('1 entrada de proveedor');
  await expect(preview).toContainText('Omitidos o a revisar');
  await expect(preview).toContainText('A la entrada 1 le falta la URL del manifiesto.');
  await expect(preview).not.toContainText('Entry 1 is missing a manifest URL.');
  await expect(preview).toContainText('Solo registro');
  await expect(preview).toContainText(
    'Guardar almacena el nombre y la URL de este registro. No añade entradas de proveedor ni instala código de proveedor.',
  );

  await dialog.getByRole('button', { name: 'Importar registro' }).click();
  await expect(dialog).not.toBeVisible();

  const registries = page.getByRole('region', { name: 'Registros importados' });
  await expect(registries).toContainText('Audit Registry');
  await expect(registries).toContainText('https://registry.audit.test/index.json');
});
