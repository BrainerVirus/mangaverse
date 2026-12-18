// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { activateLocale } from '@/i18n/runtime';
import { LocaleScope } from '@/i18n/LocaleScope';

const captured = vi.hoisted(() => ({
  page: [] as unknown[],
  detail: [] as unknown[],
  install: [] as unknown[],
  recipe: [] as unknown[],
  registry: [] as unknown[],
  manualKey: [] as unknown[],
}));

vi.mock('@app/extensions', () => ({
  ExtensionsPage: (props: Record<string, unknown>) => {
    captured.page.push(props['labels']);
    return null;
  },
  ProviderDetailPage: (props: Record<string, unknown>) => {
    captured.detail.push(props['labels']);
    return null;
  },
  InstallProviderDialog: (props: Record<string, unknown>) => {
    captured.install.push(props['labels']);
    return null;
  },
  RecipeInstallDialog: (props: Record<string, unknown>) => {
    captured.recipe.push(props['labels']);
    return null;
  },
  RegistryImportDialog: (props: Record<string, unknown>) => {
    captured.registry.push(props['labels']);
    return null;
  },
  ManualPublisherKeyDialog: (props: Record<string, unknown>) => {
    captured.manualKey.push(props['labels']);
    return null;
  },
}));

import {
  LocalizedExtensionsPage,
  LocalizedInstallProviderDialog,
  LocalizedManualPublisherKeyDialog,
  LocalizedProviderDetailPage,
  LocalizedRecipeInstallDialog,
  LocalizedRegistryImportDialog,
} from '../components/LocalizedExtensions.js';

const PAGE_PROPS = {
  data: undefined,
  isLoading: false,
  isError: false,
  onOpenProvider: () => {},
  onInstallProvider: () => {},
  onInstallRecipe: () => {},
  onImportRegistry: () => {},
  onTrustPublisherKey: () => {},
  onExportExtensions: () => {},
  onToggleEnabled: () => {},
};

const DETAIL_PROPS = {
  providerId: 'demo',
  data: undefined,
  isLoading: false,
  isError: false,
  onToggleEnabled: () => {},
  onSaveSettings: () => {},
  onRemove: () => {},
};

const INSTALL_PROPS = {
  open: false,
  onOpenChange: () => {},
  manifestUrl: '',
  onManifestUrlChange: () => {},
  session: null,
  isLoading: false,
  errorMessage: null,
  onFetchManifest: () => {},
  onConfirmInstall: () => {},
  onCancel: () => {},
};

const RECIPE_PROPS = {
  open: false,
  onOpenChange: () => {},
  review: null,
  isLoading: false,
  errorMessage: null,
  onReviewText: () => {},
  onReviewUrl: () => {},
  onReviewFile: () => {},
  onConfirm: () => {},
  onCancel: () => {},
};

const REGISTRY_PROPS = {
  open: false,
  onOpenChange: () => {},
  jsonText: '',
  onJsonTextChange: () => {},
  url: '',
  onUrlChange: () => {},
  preview: null,
  preparation: null,
  isLoading: false,
  errorMessage: null,
  onPreviewText: () => {},
  onPreviewUrl: () => {},
  onConfirm: () => {},
  onCancel: () => {},
};

const MANUAL_KEY_PROPS = {
  open: false,
  onOpenChange: () => {},
  preview: null,
  trusted: null,
  isLoading: false,
  error: null,
  onPreview: () => {},
  onTrustKey: () => {},
  onReset: () => {},
};

afterEach(async () => {
  cleanup();
  captured.page = [];
  captured.detail = [];
  captured.install = [];
  captured.recipe = [];
  captured.registry = [];
  captured.manualKey = [];
  await activateLocale('en');
});

it('resolves stable label objects per locale and switches them when the catalog changes', async () => {
  await activateLocale('en');
  const { rerender } = render(
    <LocaleScope>
      <LocalizedExtensionsPage {...PAGE_PROPS} />
      <LocalizedProviderDetailPage {...DETAIL_PROPS} />
      <LocalizedInstallProviderDialog {...INSTALL_PROPS} />
      <LocalizedRecipeInstallDialog {...RECIPE_PROPS} />
      <LocalizedRegistryImportDialog {...REGISTRY_PROPS} />
      <LocalizedManualPublisherKeyDialog {...MANUAL_KEY_PROPS} />
    </LocaleScope>,
  );
  rerender(
    <LocaleScope>
      <LocalizedExtensionsPage {...PAGE_PROPS} />
      <LocalizedProviderDetailPage {...DETAIL_PROPS} />
      <LocalizedInstallProviderDialog {...INSTALL_PROPS} />
      <LocalizedRecipeInstallDialog {...RECIPE_PROPS} />
      <LocalizedRegistryImportDialog {...REGISTRY_PROPS} />
      <LocalizedManualPublisherKeyDialog {...MANUAL_KEY_PROPS} />
    </LocaleScope>,
  );

  for (const list of Object.values(captured)) {
    expect(list).toHaveLength(2);
    expect(list[0]).toBe(list[1]);
  }

  const englishPage = captured.page[0] as {
    extensionsTitle: string;
    providerCount: (n: number) => string;
    retry: string;
    emptyNoProviderTitle: string;
    emptyNoProviderDescription: string;
  };
  expect(englishPage.extensionsTitle).toBe('Extensions');
  expect(englishPage.providerCount(2)).toBe('2 installed providers');
  expect(englishPage.retry).toBe('Retry');
  expect(englishPage.emptyNoProviderTitle).toBe('No provider installed');
  expect(englishPage.emptyNoProviderDescription).toBe(
    'Install a provider to start discovering and reading manga.',
  );
  const englishDetail = captured.detail[0] as {
    backToExtensions: string;
    close: string;
    retry: string;
    providerNotFoundTitle: string;
    trustNotice: { close: string };
    affectedTitlesTitle: string;
    affectedTitlesCount: (count: number) => string;
    affectedTitlesChooseSource: string;
    affectedTitlesChooseSourceAria: (title: string) => string;
    affectedTitlesNoAlternate: string;
    affectedTitlesManageProviders: string;
    affectedTitlesFailed: string;
    affectedTitlesSkipped: string;
    affectedTitlesShowAll: (count: number) => string;
    affectedTitlesShowFewer: string;
    settingsForm: {
      validationError: (code: string, fallbackMessage: string) => string;
    };
  };
  expect(englishDetail.backToExtensions).toBe('Back to extensions');
  expect(englishDetail.affectedTitlesTitle).toBe('Affected titles');
  expect(englishDetail.affectedTitlesCount(1)).toBe('1 library title uses this provider');
  expect(englishDetail.affectedTitlesCount(3)).toBe('3 library titles use this provider');
  expect(englishDetail.affectedTitlesChooseSource).toBe('Choose another source');
  expect(englishDetail.affectedTitlesChooseSourceAria('Broken Title')).toBe(
    'Choose another source for Broken Title',
  );
  expect(englishDetail.affectedTitlesNoAlternate).toContain('No other provider is installed');
  expect(englishDetail.affectedTitlesManageProviders).toBe('Manage providers');
  expect(englishDetail.affectedTitlesFailed).toBe('Failed');
  expect(englishDetail.affectedTitlesSkipped).toBe('Skipped');
  expect(englishDetail.affectedTitlesShowAll(7)).toBe('Show all 7');
  expect(englishDetail.affectedTitlesShowFewer).toBe('Show fewer');
  expect(englishDetail.close).toBe('Close');
  expect(englishDetail.retry).toBe('Retry');
  expect(englishDetail.providerNotFoundTitle).toBe('Provider not found');
  expect(englishDetail.trustNotice.close).toBe('Close');
  expect(
    englishDetail.settingsForm.validationError('extensions.core.settings.bad_rate_limit', 'x'),
  ).toBe('Rate limit must be a non-negative number.');
  const englishInstall = captured.install[0] as { title: string; close: string };
  expect(englishInstall.title).toBe('Install provider');
  expect(englishInstall.close).toBe('Close');
  const englishRecipe = captured.recipe[0] as { reviewUpdateTitle: string; close: string };
  expect(englishRecipe.reviewUpdateTitle).toBe('Review recipe update');
  expect(englishRecipe.close).toBe('Close');
  const englishRegistry = captured.registry[0] as { registryOnlyBody: string; close: string };
  expect(englishRegistry.registryOnlyBody).toContain('adds no provider entries');
  expect(englishRegistry.close).toBe('Close');
  const englishManualKey = captured.manualKey[0] as { title: string; close: string };
  expect(englishManualKey.title).toBe('Trust a publisher key');
  expect(englishManualKey.close).toBe('Close');

  await activateLocale('es');
  rerender(
    <LocaleScope>
      <LocalizedExtensionsPage {...PAGE_PROPS} />
      <LocalizedProviderDetailPage {...DETAIL_PROPS} />
      <LocalizedInstallProviderDialog {...INSTALL_PROPS} />
      <LocalizedRecipeInstallDialog {...RECIPE_PROPS} />
      <LocalizedRegistryImportDialog {...REGISTRY_PROPS} />
      <LocalizedManualPublisherKeyDialog {...MANUAL_KEY_PROPS} />
    </LocaleScope>,
  );

  const spanishPage = captured.page.at(-1) as typeof englishPage;
  expect(spanishPage).not.toBe(captured.page[0]);
  expect(spanishPage.extensionsTitle).toBe('Extensiones');
  expect(spanishPage.providerCount(2)).toBe('2 proveedores instalados');
  expect(spanishPage.retry).toBe('Reintentar');
  expect(spanishPage.emptyNoProviderTitle).toBe('No hay ningún proveedor instalado');
  expect(spanishPage.emptyNoProviderDescription).toBe(
    'Instala un proveedor para empezar a descubrir y leer manga.',
  );
  const spanishDetail = captured.detail.at(-1) as typeof englishDetail;
  expect(spanishDetail.backToExtensions).toBe('Volver a extensiones');
  expect(spanishDetail.affectedTitlesTitle).toBe('Títulos afectados');
  expect(spanishDetail.affectedTitlesCount(1)).toBe('1 título de la biblioteca usa este proveedor');
  expect(spanishDetail.affectedTitlesCount(2)).toBe(
    '2 títulos de la biblioteca usan este proveedor',
  );
  expect(spanishDetail.affectedTitlesChooseSource).toBe('Elegir otra fuente');
  expect(spanishDetail.affectedTitlesChooseSourceAria('Título roto')).toBe(
    'Elegir otra fuente para Título roto',
  );
  expect(spanishDetail.affectedTitlesNoAlternate).toContain('No hay otro proveedor instalado');
  expect(spanishDetail.affectedTitlesManageProviders).toBe('Gestionar proveedores');
  expect(spanishDetail.close).toBe('Cerrar');
  expect(spanishDetail.retry).toBe('Reintentar');
  expect(spanishDetail.providerNotFoundTitle).toBe('Proveedor no encontrado');
  expect(spanishDetail.trustNotice.close).toBe('Cerrar');
  expect(
    spanishDetail.settingsForm.validationError(
      'extensions.core.settings.bad_languages',
      'Fallback.',
    ),
  ).toBe('Introduce al menos un idioma para una lista de idiomas o elige otra opción de idioma.');
  expect(
    spanishDetail.settingsForm.validationError(
      'extensions.core.settings.bad_rate_limit',
      'Fallback.',
    ),
  ).toBe('El límite de peticiones debe ser un número no negativo.');
  expect(spanishDetail.settingsForm.validationError('unknown.code', 'Fallback.')).toBe('Fallback.');
  const spanishInstall = captured.install.at(-1) as typeof englishInstall;
  expect(spanishInstall.title).toBe('Instalar proveedor');
  expect(spanishInstall.close).toBe('Cerrar');
  const spanishRecipe = captured.recipe.at(-1) as typeof englishRecipe;
  expect(spanishRecipe.reviewUpdateTitle).toBe('Revisar actualización de receta');
  expect(spanishRecipe.close).toBe('Cerrar');
  const spanishRegistry = captured.registry.at(-1) as typeof englishRegistry;
  expect(spanishRegistry.registryOnlyBody).toContain('No añade entradas de proveedor');
  expect(spanishRegistry.close).toBe('Cerrar');
  const spanishManualKey = captured.manualKey.at(-1) as typeof englishManualKey;
  expect(spanishManualKey.title).toBe('Confiar en una clave del editor');
  expect(spanishManualKey.close).toBe('Cerrar');
});
