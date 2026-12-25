/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { err, ok } from '@app/shared';
import type * as RouterModule from '@tanstack/react-router';

const mocks = vi.hoisted(() => ({
  db: { id: 'fake-db' } as unknown,
  dbStatus: 'ready' as string,
  desktop: false,
  search: {} as Record<string, unknown>,
  childMatches: [] as unknown[],
  navigate: vi.fn<(...args: never[]) => Promise<void>>(),
  captured: {
    page: null as Record<string, unknown> | null,
    install: null as Record<string, unknown> | null,
    recipe: null as Record<string, unknown> | null,
    registry: null as Record<string, unknown> | null,
    keyDialog: null as Record<string, unknown> | null,
  },
  unreachable: new Map<string, { cause: string }>(),
  fetchExtensionsPage: vi.fn<(...args: never[]) => Promise<unknown>>(),
  prepareExtensionImport: vi.fn<(...args: never[]) => Promise<unknown>>(),
  fetchExtensionImportDocumentFromUrl: vi.fn<(...args: never[]) => Promise<unknown>>(),
  parseExtensionImportDocument: vi.fn<(...args: never[]) => unknown>(),
  verifyExtensionImportPreview: vi.fn<(...args: never[]) => Promise<unknown>>(),
  importExtensionRegistry: vi.fn<(...args: never[]) => Promise<unknown>>(),
  trustCustomPublisherKey: vi.fn<(...args: never[]) => Promise<unknown>>(),
  previewManualPublisherKey: vi.fn<(...args: never[]) => Promise<unknown>>(),
  trustManualPublisherKey: vi.fn<(...args: never[]) => Promise<unknown>>(),
  confirmExtensionImport: vi.fn<(...args: never[]) => Promise<unknown>>(),
  exportExtensionRegistryData: vi.fn<(...args: never[]) => Promise<unknown>>(),
  downloadJson: vi.fn<(...args: never[]) => void>(),
  prepareManualProviderInstall: vi.fn<(...args: never[]) => Promise<unknown>>(),
  confirmProviderInstall: vi.fn<(...args: never[]) => Promise<unknown>>(),
  createExtensionInstallSession: vi.fn<() => unknown>(),
  setProviderEnabled: vi.fn<(...args: never[]) => Promise<unknown>>(),
  revokeProviderNetworkAccess: vi.fn<(...args: never[]) => Promise<void>>(),
  syncProviderNetworkAllowlist: vi.fn<(...args: never[]) => Promise<void>>(),
  syncProviderNetworkAllowlistReported: vi.fn<(...args: never[]) => Promise<void>>(),
  refreshRecipeProviderBindings: vi.fn<(...args: never[]) => Promise<void>>(),
  flushLocalDb: vi.fn<() => Promise<void>>(),
  createUserInitiatedFetch: vi.fn<() => typeof fetch>(),
  userFetch: vi.fn<typeof fetch>(),
  recipeController: {
    review: null,
    ready: true,
    isLoading: false,
    error: null,
    prepareText: vi.fn<(...args: never[]) => void>(),
    prepareUrl: vi.fn<(...args: never[]) => void>(),
    prepareFile: vi.fn<(...args: never[]) => void>(),
    confirm: vi.fn<() => void>(),
    reset: vi.fn<() => void>(),
    trustedKey: null as Record<string, unknown> | null,
    trustKey: vi.fn<(...args: never[]) => void>(),
  },
  useRecipeInstall: vi.fn<(...args: never[]) => unknown>(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof RouterModule>();
  return {
    ...actual,
    createLazyFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useSearch: () => mocks.search,
    }),
    useNavigate: () => mocks.navigate,
    useChildMatches: ({ select }: { select: (m: unknown[]) => unknown }) =>
      select(mocks.childMatches),
    Outlet: () => <output data-testid="extensions-outlet" />,
  };
});

vi.mock('@app/extensions', () => ({
  extensionsQueryKeys: {
    updates: () => ['extension-updates'],
    all: ['extensions'],
    page: () => ['extensions', 'page'],
    providerSettings: (providerId: string) => ['extensions', 'settings', providerId],
  },
  fetchExtensionsPage: mocks.fetchExtensionsPage,
  prepareExtensionImport: mocks.prepareExtensionImport,
  fetchExtensionImportDocumentFromUrl: mocks.fetchExtensionImportDocumentFromUrl,
  parseExtensionImportDocument: mocks.parseExtensionImportDocument,
  verifyExtensionImportPreview: mocks.verifyExtensionImportPreview,
  importExtensionRegistry: mocks.importExtensionRegistry,
  trustCustomPublisherKey: mocks.trustCustomPublisherKey,
  previewManualPublisherKey: mocks.previewManualPublisherKey,
  trustManualPublisherKey: mocks.trustManualPublisherKey,
  confirmExtensionImport: mocks.confirmExtensionImport,
  exportExtensionRegistryData: mocks.exportExtensionRegistryData,
  downloadJson: mocks.downloadJson,
  prepareManualProviderInstall: mocks.prepareManualProviderInstall,
  confirmProviderInstall: mocks.confirmProviderInstall,
  createExtensionInstallSession: mocks.createExtensionInstallSession,
  setProviderEnabled: mocks.setProviderEnabled,
  loadProviderSettings: vi.fn<() => Promise<Record<string, unknown>>>(async () => ({})),
  ExtensionsPage: (props: Record<string, unknown>) => {
    mocks.captured.page = props;
    return <div data-testid="extensions-page" />;
  },
  InstallProviderDialog: (props: Record<string, unknown>) => {
    mocks.captured.install = props;
    return props.open === true ? <div data-testid="install-dialog" /> : null;
  },
  RecipeInstallDialog: (props: Record<string, unknown>) => {
    mocks.captured.recipe = props;
    return props.open === true ? <div data-testid="recipe-dialog" /> : null;
  },
  RegistryImportDialog: (props: Record<string, unknown>) => {
    mocks.captured.registry = props;
    return props.open === true ? <div data-testid="registry-dialog" /> : null;
  },
  ManualPublisherKeyDialog: (props: Record<string, unknown>) => {
    mocks.captured.keyDialog = props;
    return props.open === true ? <div data-testid="manual-key-dialog" /> : null;
  },
}));

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
}));

vi.mock('../../lib/use-recipe-install.js', () => ({
  useRecipeInstall: mocks.useRecipeInstall,
}));

vi.mock('../../lib/provider-reachability.js', () => ({
  useProviderUnreachableMap: () => mocks.unreachable,
}));

vi.mock('../../lib/provider-fetch.js', () => ({
  createUserInitiatedFetch: mocks.createUserInitiatedFetch,
}));

vi.mock('../../lib/provider-registry.js', () => ({
  refreshRecipeProviderBindings: mocks.refreshRecipeProviderBindings,
}));

vi.mock('../../lib/provider-allowlist-sync.js', () => ({
  revokeProviderNetworkAccess: mocks.revokeProviderNetworkAccess,
  syncProviderNetworkAllowlist: mocks.syncProviderNetworkAllowlist,
  syncProviderNetworkAllowlistReported: mocks.syncProviderNetworkAllowlistReported,
}));

vi.mock('../../lib/local-db.js', () => ({
  flushLocalDb: mocks.flushLocalDb,
}));

vi.mock('../../features/diagnostics/create-app-platform-adapter.js', () => ({
  hasDesktopBridge: () => mocks.desktop,
}));

vi.mock('../../lib/app-feedback.js', () => ({
  actionFailureMessage: (error: unknown, fallback: string) =>
    typeof error === 'object' &&
    error !== null &&
    !(error instanceof Error) &&
    typeof (error as { message?: unknown }).message === 'string'
      ? (error as { message: string }).message
      : fallback,
}));

import { Route } from '../extensions.lazy.js';

/** An address that still opens the page the store replaced, with no dialog on it. */
const OLD_PAGE = { reinstall: 'none' };

const ExtensionsRoute = (Route.options as { component: () => JSX.Element }).component;
const DB = { id: 'fake-db' } as never;

function renderRoute() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const element = (
    <QueryClientProvider client={client}>
      <ExtensionsRoute />
    </QueryClientProvider>
  );
  const utils = render(element);
  return {
    ...utils,
    client,
    invalidate,
    rerenderRoute: () =>
      utils.rerender(
        <QueryClientProvider client={client}>
          <ExtensionsRoute />
        </QueryClientProvider>,
      ),
  };
}

const pageProps = () => mocks.captured.page!;
const installProps = () => mocks.captured.install!;
const recipeProps = () => mocks.captured.recipe!;
const registryProps = () => mocks.captured.registry!;
const keyDialogProps = () => mocks.captured.keyDialog!;

async function invoke(fn: () => void) {
  await act(async () => {
    fn();
  });
}

beforeEach(() => {
  mocks.db = DB;
  mocks.dbStatus = 'ready';
  mocks.desktop = false;
  mocks.search = OLD_PAGE;
  mocks.childMatches = [];
  mocks.captured = {
    page: null,
    install: null,
    recipe: null,
    registry: null,
    keyDialog: null,
  };
  mocks.unreachable = new Map();
  mocks.navigate.mockReset().mockResolvedValue(undefined);
  mocks.fetchExtensionsPage.mockReset().mockResolvedValue({ providers: [], total: 0 });
  mocks.prepareExtensionImport.mockReset();
  mocks.fetchExtensionImportDocumentFromUrl.mockReset();
  mocks.parseExtensionImportDocument.mockReset().mockReturnValue(ok({ kind: 'registry' }));
  mocks.verifyExtensionImportPreview
    .mockReset()
    .mockImplementation(async (preview: unknown) => ok(preview));
  mocks.importExtensionRegistry.mockReset();
  mocks.trustCustomPublisherKey.mockReset();
  mocks.previewManualPublisherKey.mockReset();
  mocks.trustManualPublisherKey.mockReset();
  mocks.confirmExtensionImport.mockReset();
  mocks.exportExtensionRegistryData.mockReset();
  mocks.downloadJson.mockReset();
  mocks.prepareManualProviderInstall.mockReset();
  mocks.confirmProviderInstall.mockReset();
  mocks.createExtensionInstallSession.mockReset().mockImplementation(() => ({ step: 'start' }));
  mocks.setProviderEnabled.mockReset().mockResolvedValue(ok(undefined));
  mocks.revokeProviderNetworkAccess
    .mockReset()
    .mockImplementation(async (_id: string, commit: () => Promise<void>) => {
      await commit();
    });
  mocks.syncProviderNetworkAllowlist.mockReset().mockResolvedValue(undefined);
  mocks.syncProviderNetworkAllowlistReported.mockReset().mockResolvedValue(undefined);
  mocks.refreshRecipeProviderBindings.mockReset().mockResolvedValue(undefined);
  mocks.flushLocalDb.mockReset().mockResolvedValue(undefined);
  mocks.createUserInitiatedFetch.mockReset().mockReturnValue(mocks.userFetch);
  mocks.recipeController.prepareText.mockReset();
  mocks.recipeController.prepareUrl.mockReset();
  mocks.recipeController.prepareFile.mockReset();
  mocks.recipeController.confirm.mockReset();
  mocks.recipeController.reset.mockReset();
  mocks.recipeController.trustKey.mockReset();
  mocks.recipeController.trustedKey = null;
  mocks.useRecipeInstall.mockReset().mockReturnValue(mocks.recipeController);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ExtensionsRoute index', () => {
  it('while loading, the page receives loading and no fetch happens', async () => {
    mocks.dbStatus = 'loading';
    renderRoute();

    expect(pageProps().isLoading).toBe(true);
    expect(mocks.fetchExtensionsPage).not.toHaveBeenCalled();
  });

  it('fetches the page for the web runtime and maps unreachable causes', async () => {
    mocks.unreachable = new Map([['fake', { cause: 'quota' }]]) as never;
    const pageData = { providers: [{ id: 'fake' }] };
    mocks.fetchExtensionsPage.mockResolvedValue(pageData);
    renderRoute();

    await waitFor(() => expect(mocks.fetchExtensionsPage).toHaveBeenCalledWith(DB, 'web'));
    await waitFor(() => expect(pageProps().data).toBe(pageData));
    expect(pageProps().providerFailures).toEqual({ fake: 'quota' });
    expect(pageProps().isLoading).toBe(false);
    expect(pageProps().isError).toBe(false);
  });

  it('on desktop the page fetch uses the desktop runtime', async () => {
    mocks.desktop = true;
    renderRoute();

    await waitFor(() => expect(mocks.fetchExtensionsPage).toHaveBeenCalledWith(DB, 'desktop'));
  });

  it('a provider child route keeps the extensions master page and renders the detail outlet', () => {
    mocks.childMatches = [{ routeId: '/extensions/$providerId', pathname: '/extensions/demo' }];
    renderRoute();

    expect(mocks.captured.page?.detailContent).toBeDefined();
    expect(mocks.captured.page).not.toBeNull();
    expect(pageProps().hasDetailRoute).toBe(true);
    expect(pageProps().selectedProviderId).toBe('demo');
  });

  it('page open actions navigate to provider, install and recipe intents', async () => {
    renderRoute();
    await waitFor(() => expect(pageProps()).toBeTruthy());

    await invoke(() => (pageProps().onOpenProvider as (id: string) => void)('fake'));
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/extensions/$providerId',
      params: { providerId: 'fake' },
      state: expect.any(Function),
    });
    const stateFn = mocks.navigate.mock.calls.at(-1)![0].state as (
      previous: Record<string, unknown>,
    ) => Record<string, unknown>;
    expect(stateFn({ keep: 1 })).toEqual({ keep: 1, navigationOpener: 'extensions' });

    await invoke(() => (pageProps().onInstallProvider as () => void)());
    expect(mocks.navigate).toHaveBeenLastCalledWith({ search: { install: true } });

    await invoke(() => (pageProps().onInstallRecipe as () => void)());
    expect(mocks.recipeController.reset).toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenLastCalledWith({ search: { recipe: true } });

    await invoke(() => (pageProps().onTrustPublisherKey as () => void)());
    expect(mocks.navigate).toHaveBeenLastCalledWith({ search: { key: true } });
  });
});

describe('ExtensionsRoute install intent and dialog', () => {
  it('?install=1 opens the dialog once the db is ready, and only once per visit', async () => {
    mocks.dbStatus = 'loading';
    mocks.search = { install: true };
    const { rerenderRoute } = renderRoute();
    expect(installProps().open).toBe(false);

    mocks.dbStatus = 'ready';
    rerenderRoute();
    await waitFor(() => expect(installProps().open).toBe(true));
    expect(mocks.createExtensionInstallSession).toHaveBeenCalledTimes(1);

    rerenderRoute();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.createExtensionInstallSession).toHaveBeenCalledTimes(1);

    // Leaving the intent re-arms it for the next visit.
    mocks.search = OLD_PAGE;
    rerenderRoute();
    mocks.search = { install: true };
    rerenderRoute();
    await waitFor(() => expect(mocks.createExtensionInstallSession).toHaveBeenCalledTimes(2));
  });

  it('closing the dialog via onOpenChange resets it and clears the search', async () => {
    mocks.search = { install: true };
    renderRoute();
    await waitFor(() => expect(installProps().open).toBe(true));
    expect(installProps().session).toEqual({ step: 'start' });

    await invoke(() => (installProps().onOpenChange as (open: boolean) => void)(false));

    expect(mocks.navigate).toHaveBeenCalledWith({ search: {} });
    await waitFor(() => expect(installProps().open).toBe(false));
    expect(installProps().session).toBeNull();

    await invoke(() => (installProps().onOpenChange as (open: boolean) => void)(true));
    expect(installProps().open).toBe(true);
  });

  it('fetching a manifest aborts the previous fetch and surfaces a manifest-invalid session error', async () => {
    mocks.search = { install: true };
    const readySession = { step: 'ready' };
    const invalidSession = { step: 'manifestInvalid', lastError: { message: 'bad manifest' } };
    mocks.prepareManualProviderInstall
      .mockResolvedValueOnce(ok(readySession))
      .mockResolvedValueOnce(ok(invalidSession));
    renderRoute();
    await waitFor(() => expect(installProps().open).toBe(true));

    await invoke(() =>
      (installProps().onManifestUrlChange as (value: string) => void)(
        '  https://x/manifest.json  ',
      ),
    );
    await invoke(() => (installProps().onFetchManifest as () => void)());
    await waitFor(() => expect(installProps().session).toBe(readySession));
    expect(mocks.prepareManualProviderInstall).toHaveBeenCalledWith('https://x/manifest.json', {
      fetch: mocks.userFetch,
      signal: expect.any(AbortSignal),
    });
    const firstSignal = (
      mocks.prepareManualProviderInstall.mock.calls[0]![1] as { signal: AbortSignal }
    ).signal;
    expect(installProps().errorMessage).toBeNull();

    await invoke(() => (installProps().onFetchManifest as () => void)());
    await waitFor(() => expect(installProps().errorMessage).toBe('bad manifest'));
    expect(firstSignal.aborted).toBe(true);
  });

  it('a failed manifest fetch shows its message; confirming a valid session installs durably', async () => {
    mocks.search = { install: true };
    const session = { step: 'ready' };
    mocks.prepareManualProviderInstall
      .mockRejectedValueOnce({ code: 'manifest', message: 'manifest boom' })
      .mockResolvedValueOnce(ok(session));
    mocks.confirmProviderInstall.mockResolvedValue(ok({ providerId: 'fake' }));
    const { invalidate } = renderRoute();
    await waitFor(() => expect(installProps().open).toBe(true));

    await invoke(() => (installProps().onFetchManifest as () => void)());
    await waitFor(() => expect(installProps().errorMessage).toBe('manifest boom'));

    await invoke(() => (installProps().onFetchManifest as () => void)());
    await waitFor(() => expect(installProps().session).toBe(session));

    await invoke(() => (installProps().onConfirmInstall as () => void)());
    await waitFor(() => expect(mocks.confirmProviderInstall).toHaveBeenCalledWith(DB, session));
    expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
    expect(mocks.syncProviderNetworkAllowlistReported).toHaveBeenCalledWith(DB);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['extensions'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['search', 'providers'] });
    await waitFor(() => expect(installProps().open).toBe(false));
    expect(mocks.navigate).toHaveBeenCalledWith({ search: {} });
  });

  it('a failed confirm keeps the dialog open with its error', async () => {
    mocks.search = { install: true };
    const session = { step: 'ready' };
    mocks.prepareManualProviderInstall.mockResolvedValue(ok(session));
    mocks.confirmProviderInstall.mockResolvedValue(
      err({ code: 'install', message: 'install boom' }),
    );
    renderRoute();
    await waitFor(() => expect(installProps().open).toBe(true));
    await invoke(() => (installProps().onFetchManifest as () => void)());
    await waitFor(() => expect(installProps().session).toBe(session));

    await invoke(() => (installProps().onConfirmInstall as () => void)());

    await waitFor(() => expect(installProps().errorMessage).toBe('install boom'));
    expect(installProps().open).toBe(true);
    expect(mocks.flushLocalDb).not.toHaveBeenCalled();
  });

  it('cancelling the dialog resets session state without confirming', async () => {
    mocks.search = { install: true };
    renderRoute();
    await waitFor(() => expect(installProps().open).toBe(true));

    await invoke(() => (installProps().onCancel as () => void)());

    expect(mocks.confirmProviderInstall).not.toHaveBeenCalled();
    expect(installProps().session).toBeNull();
    expect(mocks.navigate).toHaveBeenCalledWith({ search: {} });
  });
});

describe('ExtensionsRoute provider toggle', () => {
  it('enabling commits, flushes, syncs the allowlist, then refreshes recipe bindings', async () => {
    const { invalidate } = renderRoute();
    await waitFor(() => expect(pageProps()).toBeTruthy());

    await invoke(() =>
      (pageProps().onToggleEnabled as (id: string, enabled: boolean) => void)('fake', true),
    );

    await waitFor(() => expect(mocks.setProviderEnabled).toHaveBeenCalledWith(DB, 'fake', true));
    expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
    expect(mocks.syncProviderNetworkAllowlist).toHaveBeenCalledWith(DB);
    expect(mocks.revokeProviderNetworkAccess).not.toHaveBeenCalled();
    expect(mocks.refreshRecipeProviderBindings).toHaveBeenCalledWith(DB);
    await waitFor(() => expect(pageProps().pendingProviderId).toBeUndefined());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['extensions'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['search', 'providers'] });
  });

  it('disabling revokes network access around the commit', async () => {
    renderRoute();
    await waitFor(() => expect(pageProps()).toBeTruthy());

    await invoke(() =>
      (pageProps().onToggleEnabled as (id: string, enabled: boolean) => void)('fake', false),
    );

    await waitFor(() => expect(mocks.refreshRecipeProviderBindings).toHaveBeenCalledWith(DB));
    expect(mocks.revokeProviderNetworkAccess).toHaveBeenCalledWith('fake', expect.any(Function));
    expect(mocks.setProviderEnabled).toHaveBeenCalledWith(DB, 'fake', false);
    const revokeOrder = mocks.revokeProviderNetworkAccess.mock.invocationCallOrder[0]!;
    const commitOrder = mocks.setProviderEnabled.mock.invocationCallOrder[0]!;
    expect(revokeOrder).toBeLessThan(commitOrder);
    expect(mocks.syncProviderNetworkAllowlist).not.toHaveBeenCalled();
  });

  it('a failed enable never syncs access or refreshes bindings, but settles clean', async () => {
    mocks.setProviderEnabled.mockResolvedValue(err({ code: 'db', message: 'enable boom' }));
    const { invalidate } = renderRoute();
    await waitFor(() => expect(pageProps()).toBeTruthy());

    await invoke(() =>
      (pageProps().onToggleEnabled as (id: string, enabled: boolean) => void)('fake', true),
    );

    await waitFor(() => expect(mocks.setProviderEnabled).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(mocks.syncProviderNetworkAllowlist).not.toHaveBeenCalled();
    expect(mocks.refreshRecipeProviderBindings).not.toHaveBeenCalled();
    expect(pageProps().pendingProviderId).toBeUndefined();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['extensions'] });
  });

  it('with no db the toggle refuses before any provider write', async () => {
    mocks.db = null;
    renderRoute();
    await waitFor(() => expect(pageProps()).toBeTruthy());

    await invoke(() =>
      (pageProps().onToggleEnabled as (id: string, enabled: boolean) => void)('fake', true),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(mocks.setProviderEnabled).not.toHaveBeenCalled();
    expect(mocks.revokeProviderNetworkAccess).not.toHaveBeenCalled();
  });
});

describe('ExtensionsRoute recipe dialog', () => {
  it('wires the recipe controller through and closes on cancel or dismiss', async () => {
    mocks.search = { recipe: true };
    const { client } = renderRoute();
    const closeCb = mocks.useRecipeInstall.mock.calls[0]?.[2] as () => void;

    expect(mocks.useRecipeInstall).toHaveBeenCalledWith(
      DB,
      client,
      expect.any(Function),
      undefined,
    );
    expect(recipeProps().reinstall).toBeNull();
    expect(recipeProps().open).toBe(true);
    expect(recipeProps().onReviewText).toBe(mocks.recipeController.prepareText);
    expect(recipeProps().onReviewUrl).toBe(mocks.recipeController.prepareUrl);
    expect(recipeProps().onReviewFile).toBe(mocks.recipeController.prepareFile);
    expect(recipeProps().onConfirm).toBe(mocks.recipeController.confirm);
    await invoke(() =>
      (recipeProps().onTrustKey as (key: unknown) => void)({ keyId: 'custom-key-1' }),
    );
    expect(mocks.recipeController.trustKey).toHaveBeenCalledWith({ keyId: 'custom-key-1' });
    expect(recipeProps().trustedKey).toBeNull();

    closeCb();
    expect(mocks.navigate).toHaveBeenLastCalledWith({ search: {} });

    await invoke(() => (recipeProps().onCancel as () => void)());
    expect(mocks.recipeController.reset).toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenLastCalledWith({ search: {} });

    await invoke(() => (recipeProps().onOpenChange as (open: boolean) => void)(false));
    expect(mocks.recipeController.reset).toHaveBeenCalledTimes(2);
  });
});

describe('ExtensionsRoute registry import', () => {
  async function openRegistry() {
    const utils = renderRoute();
    await waitFor(() => expect(pageProps()).toBeTruthy());
    await invoke(() => (pageProps().onImportRegistry as () => void)());
    expect(registryProps().open).toBe(true);
    return utils;
  }

  it('invalid JSON is rejected with the local message before any parse', async () => {
    mocks.parseExtensionImportDocument.mockReturnValue(err({ code: 'x', message: 'bad doc' }));
    await openRegistry();

    await invoke(() => (registryProps().onJsonTextChange as (v: string) => void)('{bad json'));
    await invoke(() => (registryProps().onPreviewText as () => void)());

    expect(registryProps().errorMessage).toBe('Import JSON is not valid JSON.');
    expect(registryProps().preview).toBeNull();
    expect(mocks.parseExtensionImportDocument).not.toHaveBeenCalled();
  });

  it('a document the parser rejects surfaces the parser message', async () => {
    mocks.parseExtensionImportDocument.mockReturnValue(
      err({ code: 'x', message: 'Unsupported registry version.' }),
    );
    await openRegistry();

    await invoke(() => (registryProps().onJsonTextChange as (v: string) => void)('{"v":9}'));
    await invoke(() => (registryProps().onPreviewText as () => void)());

    expect(registryProps().errorMessage).toBe('Unsupported registry version.');
    expect(registryProps().preview).toBeNull();
  });

  it('a registry document imports durably and closes the dialog', async () => {
    mocks.parseExtensionImportDocument.mockReturnValue(ok({ kind: 'registry' }));
    mocks.importExtensionRegistry.mockResolvedValue(ok({ ok: true }));
    const { invalidate } = await openRegistry();

    await invoke(() =>
      (registryProps().onJsonTextChange as (v: string) => void)('{"registry":true}'),
    );
    await invoke(() => (registryProps().onPreviewText as () => void)());
    await waitFor(() => expect(registryProps().preview).toEqual({ kind: 'registry' }));
    expect(mocks.verifyExtensionImportPreview).toHaveBeenCalledWith(
      { kind: 'registry' },
      { db: DB },
    );
    expect(mocks.prepareExtensionImport).not.toHaveBeenCalled();

    await invoke(() => (registryProps().onConfirm as () => void)());
    await waitFor(() =>
      expect(mocks.importExtensionRegistry).toHaveBeenCalledWith(
        { document: { registry: true } },
        { db: DB },
      ),
    );
    expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['extensions'] });
    await waitFor(() => expect(registryProps().open).toBe(false));
  });

  it('a failed registry import keeps the dialog open with its message', async () => {
    mocks.parseExtensionImportDocument.mockReturnValue(ok({ kind: 'registry' }));
    mocks.importExtensionRegistry.mockResolvedValue(
      err({ code: 'import', message: 'registry boom' }),
    );
    await openRegistry();
    await invoke(() =>
      (registryProps().onJsonTextChange as (v: string) => void)('{"registry":true}'),
    );
    await invoke(() => (registryProps().onPreviewText as () => void)());
    await waitFor(() => expect(registryProps().preview).toEqual({ kind: 'registry' }));

    await invoke(() => (registryProps().onConfirm as () => void)());

    await waitFor(() => expect(registryProps().errorMessage).toBe('registry boom'));
    expect(registryProps().open).toBe(true);
    expect(mocks.flushLocalDb).not.toHaveBeenCalled();
  });

  it('a URL extension-list prepares, then confirms with warnings surfaced on the page', async () => {
    const preview = { kind: 'extension-list' };
    const preparation = { entries: [] };
    mocks.fetchExtensionImportDocumentFromUrl.mockResolvedValue(
      ok({ document: { list: true }, preview }),
    );
    mocks.prepareExtensionImport.mockResolvedValue(ok(preparation));
    mocks.confirmExtensionImport.mockResolvedValue(
      ok({ warnings: [{ message: 'w1' }, { message: 'w2' }] }),
    );
    const { invalidate } = await openRegistry();

    await invoke(() =>
      (registryProps().onUrlChange as (v: string) => void)('  https://x/list.json  '),
    );
    await invoke(() => (registryProps().onPreviewUrl as () => void)());

    await waitFor(() =>
      expect(mocks.fetchExtensionImportDocumentFromUrl).toHaveBeenCalledWith(
        'https://x/list.json',
        {
          fetch: mocks.userFetch,
          signal: expect.any(AbortSignal),
        },
      ),
    );
    await waitFor(() => expect(registryProps().preparation).toBe(preparation));
    expect(mocks.prepareExtensionImport).toHaveBeenCalledWith(preview, {
      fetch: mocks.userFetch,
      signal: expect.any(AbortSignal),
    });

    await invoke(() => (registryProps().onConfirm as () => void)());

    await waitFor(() =>
      expect(mocks.confirmExtensionImport).toHaveBeenCalledWith(preparation, { db: DB }),
    );
    expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
    expect(mocks.syncProviderNetworkAllowlistReported).toHaveBeenCalledWith(DB);
    await waitFor(() => expect(registryProps().open).toBe(false));
    await waitFor(() => expect(pageProps().importWarnings).toEqual(['w1', 'w2']));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['extensions'] });
  });

  it('a text extension-list also prepares on preview', async () => {
    const preview = { kind: 'extension-list' };
    const preparation = { entries: ['e'] };
    mocks.parseExtensionImportDocument.mockReturnValue(ok(preview));
    mocks.prepareExtensionImport.mockResolvedValue(ok(preparation));
    await openRegistry();

    await invoke(() => (registryProps().onJsonTextChange as (v: string) => void)('{"list":true}'));
    await invoke(() => (registryProps().onPreviewText as () => void)());

    await waitFor(() => expect(registryProps().preparation).toBe(preparation));
    expect(mocks.prepareExtensionImport).toHaveBeenCalledWith(preview, {
      fetch: mocks.userFetch,
      signal: expect.any(AbortSignal),
    });
  });

  it('failed URL load and failed preparation surface their messages and block confirm', async () => {
    mocks.fetchExtensionImportDocumentFromUrl
      .mockResolvedValueOnce(err({ code: 'load', message: 'load boom' }))
      .mockResolvedValueOnce(ok({ document: {}, preview: { kind: 'extension-list' } }));
    mocks.prepareExtensionImport.mockResolvedValue(err({ code: 'prep', message: 'prepare boom' }));
    mocks.importExtensionRegistry.mockClear();
    mocks.confirmExtensionImport.mockClear();
    await openRegistry();

    await invoke(() => (registryProps().onUrlChange as (v: string) => void)('https://x/bad.json'));
    await invoke(() => (registryProps().onPreviewUrl as () => void)());
    await waitFor(() => expect(registryProps().errorMessage).toBe('load boom'));
    expect(registryProps().preview).toBeNull();

    await invoke(() => (registryProps().onPreviewUrl as () => void)());
    await waitFor(() => expect(registryProps().errorMessage).toBe('prepare boom'));
    expect(registryProps().preparation).toBeNull();

    await invoke(() => (registryProps().onConfirm as () => void)());
    expect(mocks.confirmExtensionImport).not.toHaveBeenCalled();
    expect(mocks.importExtensionRegistry).not.toHaveBeenCalled();
  });

  it('confirming without a db surfaces the not-ready error through the fallback copy', async () => {
    mocks.db = null;
    mocks.parseExtensionImportDocument.mockReturnValue(ok({ kind: 'registry' }));
    await openRegistry();
    await invoke(() =>
      (registryProps().onJsonTextChange as (v: string) => void)('{"registry":true}'),
    );
    await invoke(() => (registryProps().onPreviewText as () => void)());
    await waitFor(() => expect(registryProps().preview).toEqual({ kind: 'registry' }));

    await invoke(() => (registryProps().onConfirm as () => void)());

    await waitFor(() =>
      expect(registryProps().errorMessage).toBe('Could not import the registry.'),
    );
    expect(mocks.importExtensionRegistry).not.toHaveBeenCalled();
  });

  it('a pasted signed registry entry is verified async before preview shows publisher, key and revision', async () => {
    const parsedPreview = {
      kind: 'registry',
      registries: [{ name: 'Main', registryUrl: 'https://reg.example/index.json' }],
      entries: [
        {
          name: 'Signed',
          manifestUrl: 'https://catalog.example/recipe.json',
          descriptor: { descriptorType: 'recipe' },
        },
      ],
      providers: [],
      warnings: [],
    };
    const verifiedPreview = {
      ...parsedPreview,
      entries: [
        {
          ...parsedPreview.entries[0],
          verification: {
            registryId: 'official',
            publisherId: 'mangaverse',
            keyId: 'mangaverse-slice13-reference',
            revision: 2,
          },
        },
      ],
    };
    mocks.parseExtensionImportDocument.mockReturnValue(ok(parsedPreview));
    mocks.verifyExtensionImportPreview.mockResolvedValue(ok(verifiedPreview));
    await openRegistry();

    await invoke(() =>
      (registryProps().onJsonTextChange as (v: string) => void)('{"signed":true}'),
    );
    await invoke(() => (registryProps().onPreviewText as () => void)());
    await waitFor(() => expect(registryProps().preview).toEqual(verifiedPreview));
    expect(mocks.verifyExtensionImportPreview).toHaveBeenCalledWith(parsedPreview, { db: DB });
    expect(registryProps().errorMessage).toBeNull();
    expect(mocks.prepareExtensionImport).not.toHaveBeenCalled();

    // Repeating Preview for the same document reuses the verified preview, not a second verification.
    await invoke(() => (registryProps().onPreviewText as () => void)());
    await waitFor(() => expect(registryProps().preview).toEqual(verifiedPreview));
    expect(mocks.verifyExtensionImportPreview).toHaveBeenCalledTimes(1);
  });

  it('a tampered signed registry entry shows its typed verification failure and blocks import', async () => {
    mocks.parseExtensionImportDocument.mockReturnValue(
      ok({
        kind: 'registry',
        registries: [],
        entries: [{ name: 'Tampered', manifestUrl: 'https://catalog.example/recipe.json' }],
        providers: [],
        warnings: [],
      }),
    );
    mocks.verifyExtensionImportPreview.mockResolvedValue(
      err({
        code: 'extensions.catalog.signature_invalid',
        message: 'The descriptor signature is invalid for this publisher key.',
      }),
    );
    await openRegistry();
    await invoke(() =>
      (registryProps().onJsonTextChange as (v: string) => void)('{"tampered":true}'),
    );
    await invoke(() => (registryProps().onPreviewText as () => void)());

    await waitFor(() =>
      expect(registryProps().errorMessage).toBe(
        'The descriptor signature is invalid for this publisher key.',
      ),
    );
    expect(registryProps().preview).toBeNull();
    await invoke(() => (registryProps().onConfirm as () => void)());
    expect(mocks.importExtensionRegistry).not.toHaveBeenCalled();
  });

  it('trusting a custom registry key flushes, re-verifies the preview and never imports', async () => {
    const firstUse = {
      publisherId: 'custom-publisher',
      keyId: 'custom-key-1',
      algorithm: 'Ed25519',
      publicKey: 'wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k',
      fingerprint: 'dBGrIDHriRriGJrsBWMU8WZCq_r46XoR5wWRt3sBxeo',
      displayFingerprint: 'dBGr IDHr iRri GJrs BWMU 8Q',
      status: 'first-use',
      trusted: false,
      record: {
        keyId: 'custom-key-1',
        publisherId: 'custom-publisher',
        algorithm: 'Ed25519',
        publicKey: 'wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k',
        status: 'active',
      },
    };
    const trusted = { ...firstUse, status: 'trusted-custom', trusted: true };
    const parsedPreview = {
      kind: 'registry',
      registries: [{ name: 'Custom', registryUrl: 'https://reg.example/index.json' }],
      entries: [{ name: 'Signed', manifestUrl: 'https://catalog.example/recipe.json' }],
      providers: [],
      warnings: [],
    };
    const firstPreview = {
      ...parsedPreview,
      entries: [
        {
          ...parsedPreview.entries[0],
          verification: {
            registryId: 'custom',
            publisherId: 'custom-publisher',
            keyId: 'custom-key-1',
            revision: 1,
            keyTrust: firstUse,
          },
        },
      ],
    };
    const trustedPreview = {
      ...firstPreview,
      entries: [
        {
          ...firstPreview.entries[0],
          verification: { ...firstPreview.entries[0]!.verification, keyTrust: trusted },
        },
      ],
    };
    mocks.parseExtensionImportDocument.mockReturnValue(ok(parsedPreview));
    mocks.verifyExtensionImportPreview
      .mockResolvedValueOnce(ok(firstPreview))
      .mockResolvedValueOnce(ok(trustedPreview));
    mocks.trustCustomPublisherKey.mockResolvedValue(ok(trusted));
    await openRegistry();

    await invoke(() =>
      (registryProps().onJsonTextChange as (v: string) => void)('{"signed":true}'),
    );
    await invoke(() => (registryProps().onPreviewText as () => void)());
    await waitFor(() => expect(registryProps().preview).toEqual(firstPreview));

    expect(registryProps().onTrustKey).toEqual(expect.any(Function));
    await invoke(() => (registryProps().onTrustKey as (key: unknown) => void)(firstUse));

    await waitFor(() =>
      expect(mocks.trustCustomPublisherKey).toHaveBeenCalledWith(DB, { key: firstUse }),
    );
    expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(registryProps().preview).toEqual(trustedPreview));
    expect(mocks.importExtensionRegistry).not.toHaveBeenCalled();
    expect(mocks.confirmExtensionImport).not.toHaveBeenCalled();
    expect(registryProps().errorMessage).toBeNull();
  });

  it('cancelling the registry dialog resets it closed', async () => {
    await openRegistry();

    await invoke(() => (registryProps().onCancel as () => void)());

    await waitFor(() => expect(registryProps().open).toBe(false));
    expect(registryProps().preview).toBeNull();
  });
});

describe('ExtensionsRoute manual publisher key', () => {
  const input = {
    publisherId: 'custom-publisher',
    keyId: 'custom-key-1',
    publicKey: 'wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k',
  };
  const firstUse = {
    publisherId: 'custom-publisher',
    keyId: 'custom-key-1',
    algorithm: 'Ed25519',
    publicKey: input.publicKey,
    fingerprint: 'dBGrIDHriRriGJrsBWMU8WZCq_r46XoR5wWRt3sBxeo',
    displayFingerprint: 'dBGr IDHr iRri GJrs BWMU 8Q',
    status: 'first-use',
    trusted: false,
    record: {
      keyId: 'custom-key-1',
      publisherId: 'custom-publisher',
      algorithm: 'Ed25519',
      publicKey: input.publicKey,
      status: 'active',
    },
  };
  const preview = {
    input,
    record: firstUse.record,
    fingerprint: firstUse.fingerprint,
    displayFingerprint: firstUse.displayFingerprint,
    trust: firstUse,
    official: false,
    alreadyTrusted: false,
    recorded: false,
  };
  const trusted = { ...firstUse, status: 'trusted-custom', trusted: true };

  it('opens from the key search intent and closes by resetting and clearing the search', async () => {
    mocks.search = { key: true };
    mocks.previewManualPublisherKey.mockResolvedValue(ok(preview));
    const { rerenderRoute } = renderRoute();
    await waitFor(() => expect(keyDialogProps().open).toBe(true));
    await invoke(() => (keyDialogProps().onPreview as (value: unknown) => void)(input));
    await waitFor(() => expect(keyDialogProps().preview).toEqual(preview));

    await invoke(() => (keyDialogProps().onOpenChange as (open: boolean) => void)(false));

    expect(mocks.navigate).toHaveBeenCalledWith({ search: {} });
    expect(mocks.trustManualPublisherKey).not.toHaveBeenCalled();
    await waitFor(() => expect(keyDialogProps().preview).toBeNull());
    mocks.search = OLD_PAGE;
    rerenderRoute();
    await waitFor(() => expect(keyDialogProps().open).toBe(false));
  });

  it('previews without writing, then trusts with the exact confirmed full fingerprint', async () => {
    mocks.search = { key: true };
    mocks.previewManualPublisherKey.mockResolvedValue(ok(preview));
    mocks.trustManualPublisherKey.mockResolvedValue(ok(trusted));
    const { invalidate } = renderRoute();
    await waitFor(() => expect(keyDialogProps().open).toBe(true));

    await invoke(() => (keyDialogProps().onPreview as (value: unknown) => void)(input));
    await waitFor(() => expect(keyDialogProps().preview).toEqual(preview));
    expect(mocks.previewManualPublisherKey).toHaveBeenCalledWith(input, { db: DB });
    expect(mocks.trustManualPublisherKey).not.toHaveBeenCalled();
    expect(mocks.flushLocalDb).not.toHaveBeenCalled();

    await invoke(() => (keyDialogProps().onTrustKey as (value: unknown) => void)(preview));
    await waitFor(() => expect(keyDialogProps().trusted).toEqual(trusted));
    expect(mocks.trustManualPublisherKey).toHaveBeenCalledWith(DB, {
      input,
      confirmedFingerprint: preview.fingerprint,
    });
    expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['extensions'] });
    expect(mocks.trustCustomPublisherKey).not.toHaveBeenCalled();
    expect(mocks.confirmExtensionImport).not.toHaveBeenCalled();
    expect(mocks.importExtensionRegistry).not.toHaveBeenCalled();
  });

  it('surfaces a typed substitution refusal with both fingerprints and writes nothing', async () => {
    mocks.search = { key: true };
    const refusal = {
      code: 'extensions.catalog.key_substitution',
      message:
        'The publisher key does not match the pinned fingerprint. Possible key substitution (man-in-the-middle); the key was refused.',
      details: {
        keyId: 'custom-key-1',
        publisherId: 'custom-publisher',
        pinnedFingerprint: firstUse.fingerprint,
        presentedFingerprint: 'A'.repeat(43),
      },
    };
    mocks.previewManualPublisherKey.mockResolvedValue(err(refusal));
    renderRoute();
    await waitFor(() => expect(keyDialogProps().open).toBe(true));

    await invoke(() => (keyDialogProps().onPreview as (value: unknown) => void)(input));

    await waitFor(() => expect(keyDialogProps().preview).toBeNull());
    await waitFor(() => expect(keyDialogProps().error).toEqual(refusal));
    expect(mocks.trustManualPublisherKey).not.toHaveBeenCalled();
    expect(mocks.flushLocalDb).not.toHaveBeenCalled();
  });

  it('surfaces a trust failure after preview and keeps the dialog open', async () => {
    mocks.search = { key: true };
    const refusal = {
      code: 'extensions.catalog.key_substitution',
      message:
        'The publisher key does not match the saved official or pinned key. Possible key substitution (man-in-the-middle); the key was refused.',
      details: {
        pinnedFingerprint: firstUse.fingerprint,
        presentedFingerprint: 'B'.repeat(43),
      },
    };
    mocks.previewManualPublisherKey.mockResolvedValue(ok(preview));
    mocks.trustManualPublisherKey.mockResolvedValue(err(refusal));
    renderRoute();
    await waitFor(() => expect(keyDialogProps().open).toBe(true));
    await invoke(() => (keyDialogProps().onPreview as (value: unknown) => void)(input));
    await waitFor(() => expect(keyDialogProps().preview).toEqual(preview));

    await invoke(() => (keyDialogProps().onTrustKey as (value: unknown) => void)(preview));

    await waitFor(() => expect(keyDialogProps().error).toEqual(refusal));
    expect(keyDialogProps().trusted).toBeNull();
    expect(keyDialogProps().open).toBe(true);
    expect(mocks.flushLocalDb).not.toHaveBeenCalled();
  });

  it('trusting without a ready database fails through the fallback copy and writes nothing', async () => {
    mocks.search = { key: true };
    mocks.db = null;
    mocks.previewManualPublisherKey.mockResolvedValue(ok(preview));
    renderRoute();
    await waitFor(() => expect(keyDialogProps().open).toBe(true));
    await invoke(() => (keyDialogProps().onPreview as (value: unknown) => void)(input));
    await waitFor(() => expect(keyDialogProps().preview).toEqual(preview));
    expect(mocks.previewManualPublisherKey).toHaveBeenCalledWith(input, {});

    await invoke(() => (keyDialogProps().onTrustKey as (value: unknown) => void)(preview));

    await waitFor(() =>
      expect(keyDialogProps().error).toEqual(
        expect.objectContaining({ message: 'Could not trust the publisher key.' }),
      ),
    );
    expect(mocks.trustManualPublisherKey).not.toHaveBeenCalled();
    expect(mocks.flushLocalDb).not.toHaveBeenCalled();
  });

  it('keeps the install dialog trust prop unwired because manual manifest installs never carry signatureKeyTrust', async () => {
    mocks.search = { install: true };
    renderRoute();
    await waitFor(() => expect(installProps().open).toBe(true));
    expect(installProps().onTrustKey).toBeUndefined();
  });
});

describe('ExtensionsRoute export', () => {
  it('exports the registry as a dated download and surfaces warnings', async () => {
    const data = { providers: ['fake'], warnings: [{ message: 'exp warn' }] };
    mocks.exportExtensionRegistryData.mockResolvedValue(ok(data));
    renderRoute();
    await waitFor(() => expect(pageProps()).toBeTruthy());

    await invoke(() => (pageProps().onExportExtensions as () => void)());

    await waitFor(() => expect(mocks.downloadJson).toHaveBeenCalledTimes(1));
    const [filename, content] = mocks.downloadJson.mock.calls[0]!;
    expect(filename).toMatch(/^mangaverse-extensions-\d{4}-\d{2}-\d{2}\.json$/);
    expect(JSON.parse(String(content))).toEqual(data);
    expect(pageProps().exportWarnings).toEqual(['exp warn']);
    expect(pageProps().exportError).toBeNull();
  });

  it('a failed export shows its message and downloads nothing', async () => {
    mocks.exportExtensionRegistryData.mockResolvedValue(
      err({ code: 'export', message: 'export boom' }),
    );
    renderRoute();
    await waitFor(() => expect(pageProps()).toBeTruthy());

    await invoke(() => (pageProps().onExportExtensions as () => void)());

    await waitFor(() => expect(pageProps().exportError).toBe('export boom'));
    expect(mocks.downloadJson).not.toHaveBeenCalled();
  });

  it('exporting without a db uses the fallback failure copy', async () => {
    mocks.db = null;
    renderRoute();
    await waitFor(() => expect(pageProps()).toBeTruthy());

    await invoke(() => (pageProps().onExportExtensions as () => void)());

    await waitFor(() =>
      expect(pageProps().exportError).toBe('Could not export installed extensions.'),
    );
    expect(mocks.exportExtensionRegistryData).not.toHaveBeenCalled();
  });
});
