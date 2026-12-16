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
  };
  expect(englishPage.extensionsTitle).toBe('Extensions');
  expect(englishPage.providerCount(2)).toBe('2 installed providers');
  const englishDetail = captured.detail[0] as { backToExtensions: string };
  expect(englishDetail.backToExtensions).toBe('Back to extensions');
  const englishInstall = captured.install[0] as { title: string };
  expect(englishInstall.title).toBe('Install provider');
  const englishRecipe = captured.recipe[0] as { reviewUpdateTitle: string };
  expect(englishRecipe.reviewUpdateTitle).toBe('Review recipe update');
  const englishRegistry = captured.registry[0] as { registryOnlyBody: string };
  expect(englishRegistry.registryOnlyBody).toContain('adds no provider entries');
  const englishManualKey = captured.manualKey[0] as { title: string };
  expect(englishManualKey.title).toBe('Trust a publisher key');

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
  const spanishDetail = captured.detail.at(-1) as typeof englishDetail;
  expect(spanishDetail.backToExtensions).toBe('Volver a extensiones');
  const spanishInstall = captured.install.at(-1) as typeof englishInstall;
  expect(spanishInstall.title).toBe('Instalar proveedor');
  const spanishRecipe = captured.recipe.at(-1) as typeof englishRecipe;
  expect(spanishRecipe.reviewUpdateTitle).toBe('Revisar actualización de receta');
  const spanishRegistry = captured.registry.at(-1) as typeof englishRegistry;
  expect(spanishRegistry.registryOnlyBody).toContain('No añade entradas de proveedor');
  const spanishManualKey = captured.manualKey.at(-1) as typeof englishManualKey;
  expect(spanishManualKey.title).toBe('Confiar en una clave del editor');
});
