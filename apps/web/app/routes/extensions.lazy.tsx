import { createLazyFileRoute, Outlet, useChildMatches, useNavigate } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useLingui } from '@lingui/react/macro';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  ExtensionImportPreview,
  ExtensionInstallSession,
  ExtensionListImportPreparation,
  ExtensionListImportResult,
  ExtensionRegistryExport,
} from '@app/extensions';
import {
  confirmExtensionImport,
  confirmProviderInstall,
  createExtensionInstallSession,
  downloadJson,
  exportExtensionRegistryData,
  extensionsQueryKeys,
  fetchExtensionImportDocumentFromUrl,
  fetchExtensionsPage,
  importExtensionRegistry,
  loadProviderSettings,
  parseExtensionImportDocument,
  prepareExtensionImport,
  prepareManualProviderInstall,
  setProviderEnabled,
  trustCustomPublisherKey,
  verifyExtensionImportPreview,
  type PublisherKeyTrustInfo,
} from '@app/extensions';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { getDefaultAppSettings, resolveContentSelection } from '@app/shared';
import { ContentSelectionNoMatchAlert } from '@/components/ContentSelectionNoMatchAlert.js';
import { discoverQueryKeys, searchQueryKeys } from '@/features/search';
import { appSettingsQueryOptions } from '../queries/settings-query-options.js';
import { currentAppChannel } from '../lib/app-channel.js';
import { StorePage } from '../features/store/index.js';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';
import { actionFailureMessage } from '../lib/app-feedback.js';
import { coreErrorMessage } from '../lib/core-error-copy.js';
import { extensionWarningText } from '../features/extensions/extensions-data-copy.js';
import { flushLocalDb } from '../lib/local-db.js';
import { createUserInitiatedFetch } from '../lib/provider-fetch.js';
import { refreshRecipeProviderBindings } from '../lib/provider-registry.js';
import { useProviderUnreachableMap } from '../lib/provider-reachability.js';
import { useManualPublisherKey } from '../lib/use-manual-publisher-key.js';
import { useInstalledProviderUpdates } from '../lib/provider-operations.js';
import { useRecipeInstall } from '../lib/use-recipe-install.js';
import {
  revokeProviderNetworkAccess,
  syncProviderNetworkAllowlist,
  syncProviderNetworkAllowlistReported,
} from '../lib/provider-allowlist-sync.js';
import { hasDesktopBridge } from '../features/diagnostics/create-app-platform-adapter.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  LocalizedExtensionsPage,
  LocalizedInstallProviderDialog,
  LocalizedManualPublisherKeyDialog,
  LocalizedRecipeInstallDialog,
  LocalizedRegistryImportDialog,
} from '@/features/extensions';

function useRegistryImport(db: LocalDataHandle | null, queryClient: QueryClient) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [jsonText, setJsonText] = useState('');
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<ExtensionImportPreview | null>(null);
  const [preparation, setPreparation] = useState<ExtensionListImportPreparation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const document = useRef<unknown>(undefined);
  const documentController = useRef<AbortController | null>(null);
  const prepareController = useRef<AbortController | null>(null);
  const previewCache = useRef<Map<string, ExtensionImportPreview>>(new Map());
  const previewSequence = useRef(0);

  function abortPrepare() {
    prepareController.current?.abort();
    prepareController.current = null;
  }

  function abortLoad() {
    documentController.current?.abort();
    documentController.current = null;
    abortPrepare();
  }

  function nextPrepareSignal(): AbortSignal {
    abortPrepare();
    const next = new AbortController();
    prepareController.current = next;
    return next.signal;
  }

  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- ruling: web-mutation-no-cache-write: this preview fetch only writes fetched entries to local dialog state; the import mutations invalidate the extensions query when they persist.
  const prepareMutation = useMutation({
    mutationFn: async (nextPreview: ExtensionImportPreview) => {
      const result = await prepareExtensionImport(nextPreview, {
        fetch: createUserInitiatedFetch(),
        signal: nextPrepareSignal(),
      });
      if (!result.ok) {
        throw result.error;
      }
      return result.value;
    },
    onSuccess: (value) => {
      setPreparation(value);
      setError(null);
    },
    onError: (cause) => {
      setPreparation(null);
      setError(
        actionFailureMessage(
          cause,
          t({
            id: 'extensions.error.reviewExport',
            message: 'Could not review the exported providers.',
          }),
        ),
      );
    },
  });

  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- ruling: web-mutation-no-cache-write: a document preview writes fetched data to local dialog state before the user confirms; the import mutations below invalidate the extensions query once they persist.
  const loadUrlMutation = useMutation({
    mutationFn: async (value: string) => {
      abortLoad();
      previewSequence.current += 1;
      const next = new AbortController();
      documentController.current = next;
      const result = await fetchExtensionImportDocumentFromUrl(value, {
        fetch: createUserInitiatedFetch(),
        signal: next.signal,
      });
      documentController.current = null;
      if (!result.ok) {
        throw result.error;
      }
      return result.value;
    },
    onSuccess: ({ document: loaded, preview: nextPreview }) => {
      document.current = loaded;
      setPreview(nextPreview);
      setPreparation(null);
      setError(null);
      if (nextPreview.kind === 'extension-list') {
        prepareMutation.mutate(nextPreview);
      }
    },
    onError: (cause) => {
      setPreview(null);
      setPreparation(null);
      document.current = undefined;
      setError(
        actionFailureMessage(
          cause,
          t({ id: 'extensions.error.loadDocument', message: 'Could not load the document.' }),
        ),
      );
    },
  });

  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- ruling: web-mutation-no-cache-write: paste preview verification only writes verified entries to local dialog state; the import mutation below invalidates the extensions query once it persists.
  const previewTextMutation = useMutation({
    mutationFn: async ({
      text,
      nextPreview,
      sequence,
    }: {
      text: string;
      nextPreview: ExtensionImportPreview;
      sequence: number;
    }) => {
      const cached = previewCache.current.get(text);
      if (cached !== undefined) return { preview: cached, sequence };
      const result = await verifyExtensionImportPreview(nextPreview, db === null ? {} : { db });
      if (!result.ok) {
        throw result.error;
      }
      previewCache.current.set(text, result.value);
      return { preview: result.value, sequence };
    },
    onSuccess: ({ preview: verifiedPreview, sequence }) => {
      if (sequence !== previewSequence.current) return;
      setPreview(verifiedPreview);
      setPreparation(null);
      setError(null);
    },
    onError: (cause, variables) => {
      if (variables.sequence !== previewSequence.current) return;
      setPreview(null);
      setPreparation(null);
      document.current = undefined;
      setError(
        actionFailureMessage(
          cause,
          t({
            id: 'extensions.error.verifySignatures',
            message: 'Could not verify the registry signatures.',
          }),
        ),
      );
    },
  });

  const importRegistryMutation = useMutation({
    mutationFn: async () => {
      if (db === null) {
        throw new Error(
          t({ id: 'extensions.error.dbNotReady', message: 'Database is not ready.' }),
        );
      }
      const result = await importExtensionRegistry({ document: document.current }, { db });
      if (!result.ok) {
        throw result.error;
      }
      // Durability point: an imported registry must survive an immediate reload.
      await flushLocalDb();
      return result.value;
    },
    onSuccess: () => {
      reset();
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
      void queryClient.invalidateQueries({ queryKey: discoverQueryKeys.providers() });
    },
    onError: (cause) => {
      setError(
        actionFailureMessage(
          cause,
          t({ id: 'extensions.error.importRegistry', message: 'Could not import the registry.' }),
        ),
      );
    },
  });

  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- ruling: web-mutation-no-cache-write: trusting a key writes only the device-local trust state; the success handler re-verifies the preview from that state.
  const trustKeyMutation = useMutation({
    mutationFn: async (key: PublisherKeyTrustInfo): Promise<PublisherKeyTrustInfo> => {
      if (db === null) {
        throw new Error(
          t({ id: 'extensions.error.dbNotReady', message: 'Database is not ready.' }),
        );
      }
      const result = await trustCustomPublisherKey(db, { key });
      if (!result.ok) {
        throw result.error;
      }
      await flushLocalDb();
      return result.value;
    },
    onSuccess: () => {
      if (preview === null) return;
      previewCache.current.clear();
      void verifyExtensionImportPreview(preview, db === null ? {} : { db }).then(
        (result) => {
          if (!result.ok) {
            setError(
              actionFailureMessage(
                result.error,
                t({
                  id: 'extensions.error.verifySignatures',
                  message: 'Could not verify the registry signatures.',
                }),
              ),
            );
            return;
          }
          setPreview(result.value);
          setPreparation(null);
          setError(null);
        },
        (cause: unknown) => {
          setError(
            actionFailureMessage(
              cause,
              t({
                id: 'extensions.error.verifySignatures',
                message: 'Could not verify the registry signatures.',
              }),
            ),
          );
        },
      );
    },
    onError: (cause) => {
      setError(
        actionFailureMessage(
          cause,
          t({
            id: 'extensions.error.verifyPublisherKey',
            message: 'Could not verify the publisher key.',
          }),
        ),
      );
    },
  });

  const importExtensionsMutation = useMutation({
    mutationFn: async (nextPreparation: ExtensionListImportPreparation) => {
      if (db === null) {
        throw new Error(
          t({ id: 'extensions.error.dbNotReady', message: 'Database is not ready.' }),
        );
      }
      const result = await confirmExtensionImport(nextPreparation, { db });
      if (!result.ok) {
        throw result.error;
      }
      // Durability point: confirmed installs must survive an immediate reload.
      await flushLocalDb();
      return result.value;
    },
    onSuccess: (result: ExtensionListImportResult) => {
      reset();
      setImportWarnings(result.warnings.map((warning) => extensionWarningText(warning)));
      if (db !== null) void syncProviderNetworkAllowlistReported(db);
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
      void queryClient.invalidateQueries({ queryKey: discoverQueryKeys.providers() });
    },
    onError: (cause) => {
      setError(
        actionFailureMessage(
          cause,
          t({
            id: 'extensions.error.importExtensions',
            message: 'Could not import the extensions.',
          }),
        ),
      );
    },
  });

  function reset() {
    abortLoad();
    previewSequence.current += 1;
    previewCache.current.clear();
    setOpen(false);
    setJsonText('');
    setUrl('');
    setPreview(null);
    setPreparation(null);
    document.current = undefined;
    setError(null);
  }

  function previewText() {
    const sequence = ++previewSequence.current;
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      setPreview(null);
      setPreparation(null);
      document.current = undefined;
      setError(
        t({ id: 'extensions.import.invalidJson', message: 'Import JSON is not valid JSON.' }),
      );
      return;
    }
    const result = parseExtensionImportDocument(parsed);
    if (!result.ok) {
      setPreview(null);
      setPreparation(null);
      document.current = undefined;
      setError(coreErrorMessage(result.error.code, result.error.message, result.error.details));
      return;
    }
    document.current = parsed;
    setPreparation(null);
    setError(null);
    if (result.value.kind === 'extension-list') {
      setPreview(result.value);
      prepareMutation.mutate(result.value);
      return;
    }
    setPreview(null);
    previewTextMutation.mutate({ text: jsonText, nextPreview: result.value, sequence });
  }

  return {
    open,
    openDialog() {
      previewSequence.current += 1;
      previewCache.current.clear();
      setPreview(null);
      setPreparation(null);
      document.current = undefined;
      setError(null);
      setOpen(true);
    },
    reset,
    jsonText,
    setJsonText,
    url,
    setUrl,
    preview,
    preparation,
    error,
    importWarnings,
    isLoading:
      loadUrlMutation.isPending ||
      prepareMutation.isPending ||
      previewTextMutation.isPending ||
      importRegistryMutation.isPending ||
      importExtensionsMutation.isPending ||
      trustKeyMutation.isPending,
    previewText,
    previewUrl() {
      loadUrlMutation.mutate(url.trim());
    },
    trustKey(key: PublisherKeyTrustInfo) {
      trustKeyMutation.mutate(key);
    },
    confirm() {
      if (preview?.kind === 'registry') {
        importRegistryMutation.mutate();
        return;
      }
      if (preparation !== null) {
        importExtensionsMutation.mutate(preparation);
      }
    },
  };
}

function useExtensionExport(db: LocalDataHandle | null) {
  const { t } = useLingui();
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const mutation = useMutation({
    mutationFn: async (): Promise<ExtensionRegistryExport> => {
      if (db === null) {
        throw new Error(
          t({ id: 'extensions.error.dbNotReady', message: 'Database is not ready.' }),
        );
      }
      const result = await exportExtensionRegistryData({ db });
      if (!result.ok) {
        throw result.error;
      }
      return result.value;
    },
    onSuccess: (data) => {
      setError(null);
      setWarnings(data.warnings.map((warning) => extensionWarningText(warning)));
      downloadJson(
        `mangaverse-extensions-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(data, null, 2),
      );
    },
    onError: (cause) => {
      setWarnings([]);
      setError(
        actionFailureMessage(
          cause,
          t({
            id: 'extensions.error.export',
            message: 'Could not export installed extensions.',
          }),
        ),
      );
    },
  });

  return {
    isExporting: mutation.isPending,
    error,
    warnings,
    exportExtensions() {
      setError(null);
      setWarnings([]);
      mutation.mutate();
    },
  };
}

export const Route = createLazyFileRoute('/extensions')({
  component: ExtensionsRoute,
});

/**
 * The provider detail match on screen, not the URL: the URL moves when a navigation
 * starts, and reading it here swapped the list for an empty outlet (a blank frame)
 * until the next page committed.
 */
function useProviderDetailRoute() {
  const hasProviderDetail = useChildMatches({
    select: (matches) => matches.some((match) => match.routeId === '/extensions/$providerId'),
  });
  const detailProviderId = useChildMatches({
    select: (matches) =>
      matches
        .find((match) => match.routeId === '/extensions/$providerId')
        ?.pathname.split('/')
        .at(-1),
  });
  return { hasProviderDetail, detailProviderId };
}

/** The three install/import dialogs, wired from the route's session and controller state. */
function ExtensionsDialogs({
  install,
  recipe,
  registry,
  publisherKey,
  recipeOpen,
  reinstallName,
  keyOpen,
  installContentNoMatchNotice,
  recipeContentNoMatchNotice,
  onRecipeOpenChange,
  onCancelRecipe,
  onRegistryOpenChange,
  onKeyOpenChange,
}: {
  install: Parameters<typeof LocalizedInstallProviderDialog>[0];
  recipe: ReturnType<typeof useRecipeInstall>;
  registry: ReturnType<typeof useRegistryImport>;
  publisherKey: ReturnType<typeof useManualPublisherKey>;
  recipeOpen: boolean;
  reinstallName: string | undefined;
  keyOpen: boolean;
  installContentNoMatchNotice: ReactNode;
  recipeContentNoMatchNotice: ReactNode;
  onRecipeOpenChange: (open: boolean) => void;
  onCancelRecipe: () => void;
  onRegistryOpenChange: (open: boolean) => void;
  onKeyOpenChange: (open: boolean) => void;
}) {
  return (
    <>
      <LocalizedInstallProviderDialog
        {...install}
        contentNoMatchNotice={installContentNoMatchNotice}
      />

      <LocalizedRecipeInstallDialog
        open={recipeOpen}
        onOpenChange={onRecipeOpenChange}
        review={recipe.review}
        ready={recipe.ready}
        isLoading={recipe.isLoading}
        errorMessage={recipe.error}
        contentNoMatchNotice={recipeContentNoMatchNotice}
        onReviewText={recipe.prepareText}
        onReviewUrl={recipe.prepareUrl}
        onReviewFile={recipe.prepareFile}
        onTrustKey={(key) => {
          recipe.trustKey(key);
        }}
        trustedKey={recipe.trustedKey}
        onConfirm={recipe.confirm}
        onCancel={onCancelRecipe}
        reinstall={reinstallName === undefined ? null : { providerName: reinstallName }}
      />

      <LocalizedRegistryImportDialog
        open={registry.open}
        onOpenChange={onRegistryOpenChange}
        jsonText={registry.jsonText}
        onJsonTextChange={registry.setJsonText}
        url={registry.url}
        onUrlChange={registry.setUrl}
        preview={registry.preview}
        preparation={registry.preparation}
        isLoading={registry.isLoading}
        errorMessage={registry.error}
        onTrustKey={(key) => {
          registry.trustKey(key);
        }}
        onPreviewText={() => {
          registry.previewText();
        }}
        onPreviewUrl={() => {
          registry.previewUrl();
        }}
        onConfirm={() => {
          registry.confirm();
        }}
        onCancel={() => {
          registry.reset();
        }}
      />

      <LocalizedManualPublisherKeyDialog
        open={keyOpen}
        onOpenChange={onKeyOpenChange}
        preview={publisherKey.preview}
        trusted={publisherKey.trusted}
        isLoading={publisherKey.isLoading}
        error={publisherKey.error}
        onPreview={publisherKey.previewKey}
        onTrustKey={publisherKey.trustKey}
        onReset={publisherKey.reset}
      />
    </>
  );
}

function useInstallContentNoMatchNotices(input: {
  readonly db: LocalDataHandle | null;
  readonly dbStatus: string;
  readonly installSession: ExtensionInstallSession | null;
  readonly recipe: ReturnType<typeof useRecipeInstall>;
}) {
  const previewProviderId =
    input.installSession?.step === 'awaitingConfirmation'
      ? input.installSession.preview?.providerId
      : input.recipe.review?.providerId;
  const previewOpen =
    input.dbStatus === 'ready' && input.db !== null && previewProviderId !== undefined;
  const appSettingsQuery = useQuery({
    ...appSettingsQueryOptions(input.db!),
    enabled: previewOpen,
  });
  const appContentSelection =
    appSettingsQuery.data?.settings.contentLanguages ?? getDefaultAppSettings().contentLanguages;
  const previewSettingsQuery = useQuery({
    queryKey: extensionsQueryKeys.providerSettings(previewProviderId ?? 'none'),
    queryFn: () => loadProviderSettings(input.db!, previewProviderId!),
    enabled: previewOpen,
  });
  const contentNoMatchNoticeFor = (
    testId: string,
    declaredLanguages: readonly string[] | undefined,
  ): ReactNode => {
    if (declaredLanguages === undefined) return null;
    const resolution = resolveContentSelection({
      app: appContentSelection,
      override: previewSettingsQuery.data?.contentSelection,
      declaredLanguages,
    });
    if (!resolution.noMatch) return null;
    return (
      <ContentSelectionNoMatchAlert
        testId={testId}
        context="install"
        sources={[{ available: resolution.available }]}
      />
    );
  };
  const installPreviewLanguages =
    input.installSession?.step === 'awaitingConfirmation'
      ? input.installSession.preview?.languages
      : undefined;
  return {
    installContentNoMatchNotice: contentNoMatchNoticeFor(
      'install-content-no-match',
      installPreviewLanguages,
    ),
    recipeContentNoMatchNotice: contentNoMatchNoticeFor(
      'recipe-content-no-match',
      input.recipe.review?.languages,
    ),
  };
}

/** Enable/disable one provider: revocation boundary, durability flush, then cache refresh. */
function useProviderEnabledToggle(
  db: LocalDataHandle | null,
  queryClient: QueryClient,
  setPendingProviderId: (providerId: string | undefined) => void,
) {
  const { t } = useLingui();
  return useMutation({
    meta: {
      feedback: {
        surface: 'toast',
        message: t({
          id: 'extensions.error.updateProvider',
          message: 'Could not update the provider.',
        }),
      },
    },
    mutationFn: async ({ providerId, enabled }: { providerId: string; enabled: boolean }) => {
      if (db === null) {
        throw new Error(
          t({ id: 'extensions.error.dbNotReady', message: 'Database is not ready.' }),
        );
      }
      setPendingProviderId(providerId);
      const commit = async () => {
        const result = await setProviderEnabled(db, providerId, enabled);
        if (!result.ok) {
          throw result.error;
        }
        // Durability point: the user must not be able to navigate away and lose
        // the disable to the coalesced flush window — a lost disable silently
        // resumes remote provider calls.
        await flushLocalDb();
      };
      if (enabled) {
        await commit();
        // Main grants access only from a snapshot; a failed one fails the enable.
        await syncProviderNetworkAllowlist(db);
      } else {
        // Main loses access before the disable commits, or the disable fails.
        await revokeProviderNetworkAccess(providerId, commit);
      }
      // Detail/page id lookups consult the recipe binding's enabled state, so a
      // toggle must be reflected before the next refresh or reader open.
      await refreshRecipeProviderBindings(db);
    },
    onSettled: () => {
      setPendingProviderId(undefined);
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
      void queryClient.invalidateQueries({ queryKey: discoverQueryKeys.providers() });
    },
  });
}

function ExtensionsRoute() {
  return (
    <LocaleScope>
      {currentAppChannel() === 'nightly' ? <StoreRoute /> : <LocalizedExtensionsRoute />}
    </LocaleScope>
  );
}

/**
 * The store, on nightly only for now. The settings of an installed source keep their page, and
 * a link that opens one of today's install dialogs still gets it until the store replaces them.
 */
function StoreRoute() {
  const { hasProviderDetail } = useProviderDetailRoute();
  const { install, recipe, key, reinstall, source, view } = Route.useSearch();
  if (install || recipe || key || reinstall !== undefined) return <LocalizedExtensionsRoute />;
  return hasProviderDetail ? <Outlet /> : <StorePage sourceId={source} asList={view === 'list'} />;
}

function LocalizedExtensionsRoute() {
  const { t } = useLingui();
  const navigate = useNavigate({ from: '/extensions' });
  const search = Route.useSearch();
  const { hasProviderDetail, detailProviderId } = useProviderDetailRoute();
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const [installOpen, setInstallOpen] = useState(false);
  const [manifestUrl, setManifestUrl] = useState('');
  const [installSession, setInstallSession] = useState<ExtensionInstallSession | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const [pendingProviderId, setPendingProviderId] = useState<string | undefined>(undefined);
  const registry = useRegistryImport(db, queryClient);
  const exporter = useExtensionExport(db);
  const toggleEnabledMutation = useProviderEnabledToggle(db, queryClient, setPendingProviderId);
  const unreachable = useProviderUnreachableMap();
  const providerFailures = useMemo(
    () =>
      Object.fromEntries(
        [...unreachable].map(([providerId, failure]) => [providerId, failure.cause]),
      ),
    [unreachable],
  );
  const autoInstallStarted = useRef(false);
  const manifestController = useRef<AbortController | null>(null);

  function abortManifestFetch() {
    manifestController.current?.abort();
    manifestController.current = null;
  }

  const { data, isLoading, isError } = useQuery({
    queryKey: extensionsQueryKeys.page(),
    queryFn: () => fetchExtensionsPage(db!, hasDesktopBridge() ? 'desktop' : 'web'),
    enabled: dbStatus === 'ready' && db !== null,
  });

  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- ruling: web-mutation-no-cache-write: `prepareManualProviderInstall` fetches a remote manifest and writes it to local component state (`installSession`); it mutates no cached query, and the confirm mutation below already invalidates `extensionsQueryKeys.all` once it writes.
  const fetchManifestMutation = useMutation({
    mutationFn: async (url: string) => {
      abortManifestFetch();
      const next = new AbortController();
      manifestController.current = next;
      const result = await prepareManualProviderInstall(url, {
        fetch: createUserInitiatedFetch(),
        signal: next.signal,
      });
      if (!result.ok) {
        throw result.error;
      }
      return result.value;
    },
    onSuccess: (session) => {
      setInstallSession(session);
      if (session.step === 'manifestInvalid' && session.lastError !== undefined) {
        setInstallError(
          coreErrorMessage(
            session.lastError.code,
            session.lastError.message,
            session.lastError.details,
          ),
        );
      } else {
        setInstallError(null);
      }
    },
    onError: (error: Error) => {
      setInstallError(
        actionFailureMessage(
          error,
          t({
            id: 'extensions.error.installProvider',
            message: 'Could not install this provider.',
          }),
        ),
      );
    },
  });

  const confirmInstallMutation = useMutation({
    mutationFn: async (session: ExtensionInstallSession) => {
      if (db === null) {
        throw new Error(
          t({ id: 'extensions.error.dbNotReady', message: 'Database is not ready.' }),
        );
      }
      // `confirmProviderInstall` performs the confirm transition itself; pre-transitioning
      // the session to 'installing' made it reject its own input.
      const result = await confirmProviderInstall(db, session);
      if (!result.ok) {
        throw result.error;
      }
      // Durability point: a confirmed install must survive an immediate reload.
      await flushLocalDb();
      return result.value;
    },
    onSuccess: () => {
      resetInstallState();
      if (db !== null) void syncProviderNetworkAllowlistReported(db);
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
      void queryClient.invalidateQueries({ queryKey: discoverQueryKeys.providers() });
      void navigate({ search: {} });
    },
    onError: (error: Error) => {
      setInstallError(
        actionFailureMessage(
          error,
          t({
            id: 'extensions.error.installProvider',
            message: 'Could not install this provider.',
          }),
        ),
      );
    },
  });

  const recipe = useRecipeInstall(
    db,
    queryClient,
    () => void navigate({ search: {} }),
    search.reinstall,
  );
  const reinstallName =
    search.reinstall === undefined
      ? undefined
      : (data?.providers.find((provider) => provider.id === search.reinstall)?.name ??
        search.reinstall);
  const recipeOpen = search.recipe === true;
  const publisherKey = useManualPublisherKey(db, queryClient);
  const keyOpen = search.key === true;
  const openProvider = useCallback(
    (providerId: string) => {
      void navigate({
        to: '/extensions/$providerId',
        params: { providerId },
        state: (previous) => ({ ...previous, navigationOpener: 'extensions' }),
      });
    },
    [navigate],
  );
  const updates = useInstalledProviderUpdates(db, data?.providers ?? [], {
    enabled: dbStatus === 'ready',
    onReviewUpdate: openProvider,
  });
  const { installContentNoMatchNotice, recipeContentNoMatchNotice } =
    useInstallContentNoMatchNotices({ db, dbStatus, installSession, recipe });

  function resetInstallState() {
    abortManifestFetch();
    setInstallOpen(false);
    setManifestUrl('');
    setInstallSession(null);
    setInstallError(null);
    autoInstallStarted.current = false;
  }

  const openInstallDialog = useCallback((prefillUrl?: string) => {
    setInstallSession(createExtensionInstallSession());
    // react-doctor-disable-next-line react-doctor/no-adjust-state-on-prop-change -- ruling: web-route-install-intent: the `?install=1` intent is consumed once when the DB becomes ready, not derived from props on render; the effect below carries the same ruling.
    setInstallError(null);
    // react-doctor-disable-next-line react-doctor/no-adjust-state-on-prop-change -- ruling: web-route-install-intent: opening the dialog is the one-shot side effect of the URL intent, guarded by `autoInstallStarted`.
    setInstallOpen(true);
    if (prefillUrl !== undefined) {
      setManifestUrl(prefillUrl);
    }
  }, []);

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-route-intent: `?install=1` is a navigation intent that must open the dialog once the DB is ready; deriving `installOpen` from the search param would open it before the DB settles and cannot replay the "opened once per visit" guard the ref carries.
  useEffect(() => {
    if (!search.install) {
      autoInstallStarted.current = false;
      return;
    }
    if (dbStatus !== 'ready' || autoInstallStarted.current) {
      return;
    }

    autoInstallStarted.current = true;
    // MangaDex is bundled first-party now; community installs start from a
    // user-provided manifest URL.
    openInstallDialog();
  }, [search.install, dbStatus, openInstallDialog]);

  return (
    <>
      <LocalizedExtensionsPage
        data={data}
        isLoading={dbStatus === 'loading' || isLoading}
        isError={dbStatus === 'error' || isError}
        onRetryLoad={() =>
          void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.page() })
        }
        providerFailures={providerFailures}
        pendingProviderId={pendingProviderId}
        isExporting={exporter.isExporting}
        exportError={exporter.error}
        exportWarnings={exporter.warnings}
        importWarnings={registry.importWarnings}
        onOpenProvider={openProvider}
        updates={updates}
        selectedProviderId={
          hasProviderDetail ? detailProviderId : (search.provider ?? data?.providers[0]?.id)
        }
        hasDetailRoute={hasProviderDetail}
        detailContent={hasProviderDetail && detailProviderId !== undefined ? <Outlet /> : undefined}
        onInstallProvider={() => {
          void navigate({ search: { install: true } });
        }}
        onInstallRecipe={() => {
          recipe.reset();
          void navigate({ search: { recipe: true } });
        }}
        onImportRegistry={() => {
          registry.openDialog();
        }}
        onTrustPublisherKey={() => {
          publisherKey.reset();
          void navigate({ search: { key: true } });
        }}
        onExportExtensions={() => {
          exporter.exportExtensions();
        }}
        onToggleEnabled={(providerId, enabled) => {
          toggleEnabledMutation.mutate({ providerId, enabled });
        }}
      />

      <ExtensionsDialogs
        install={{
          open: installOpen,
          onOpenChange: (open) => {
            if (!open) {
              resetInstallState();
              void navigate({ search: {} });
              return;
            }
            setInstallOpen(true);
          },
          manifestUrl,
          onManifestUrlChange: setManifestUrl,
          session: installSession,
          isLoading: fetchManifestMutation.isPending || confirmInstallMutation.isPending,
          errorMessage: installError,
          onFetchManifest: () => {
            fetchManifestMutation.mutate(manifestUrl.trim());
          },
          onConfirmInstall: () => {
            if (installSession !== null) {
              confirmInstallMutation.mutate(installSession);
            }
          },
          onCancel: () => {
            resetInstallState();
            void navigate({ search: {} });
          },
        }}
        recipe={recipe}
        registry={registry}
        publisherKey={publisherKey}
        recipeOpen={recipeOpen}
        reinstallName={reinstallName}
        keyOpen={keyOpen}
        installContentNoMatchNotice={installContentNoMatchNotice}
        recipeContentNoMatchNotice={recipeContentNoMatchNotice}
        onRecipeOpenChange={(open) => {
          if (!open) {
            recipe.reset();
            void navigate({ search: {} });
          }
        }}
        onCancelRecipe={() => {
          recipe.reset();
          void navigate({ search: {} });
        }}
        onRegistryOpenChange={(open) => {
          if (!open) registry.reset();
        }}
        onKeyOpenChange={(open) => {
          if (!open) {
            publisherKey.reset();
            void navigate({ search: {} });
          }
        }}
      />
    </>
  );
}
