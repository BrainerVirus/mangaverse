import {
  Alert,
  AlertDescription,
  AlertTitle,
  ActionMenu,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  ListRow,
  NavList,
  PageContainer,
  PageHeader,
  Skeleton,
  Switch,
  buttonSizes,
  buttonVariants,
  cn,
} from '@app/design-system';
import type { ExtensionRegistryEntry, NetworkCause } from '@app/shared';
import { networkCausePhrase } from '@app/shared';
import {
  ChevronDown,
  ExternalLink,
  FileBraces,
  KeyRound,
  LibraryBig,
  Link,
  Puzzle,
} from 'lucide-react';
import type {
  ExtensionsPageData,
  InstalledProviderSummary,
  ProviderUnreachableCauses,
} from '../types.js';
import type { ProviderUpdateCheck, ProviderUpdateReviewReason } from '../core/update-check.js';
import {
  DEFAULT_PROVIDER_TRUST_BADGE_LABELS,
  ProviderTrustBadge,
  type ProviderTrustBadgeLabels,
} from './ProviderTrustNotice.js';
import { withLabelDefaults } from './label-defaults.js';
import { defaultPermissionLabel } from './provider-data-labels.js';
import {
  DEFAULT_UPDATE_REVIEW_REASON_LABELS,
  UpdateReviewList,
  type ContentFlagNames,
} from './UpdateReviewList.js';

/** What a check the user asked for found, announced once it finishes. */
export type ExtensionsUpdateCheckSummary =
  | 'up-to-date'
  /** No update, and at least one source gets none on this device. */
  | 'not-offered'
  | 'available'
  | 'partial'
  | 'failed'
  | 'nothing'
  | 'offline';

/** Update discovery across installed providers; the host owns the checks. */
export interface ExtensionsUpdateState {
  readonly checks: Readonly<Record<string, ProviderUpdateCheck>>;
  readonly isChecking: boolean;
  readonly applyingProviderId?: string | undefined;
  readonly error?: string | null | undefined;
  readonly errorKind?: 'check' | 'update' | undefined;
  readonly checkSummary?: ExtensionsUpdateCheckSummary | null | undefined;
  readonly onCheckAll: () => void;
  readonly onApplyUpdate: (providerId: string) => void;
  readonly onReviewUpdate: (providerId: string) => void;
}

export interface ExtensionsPageProps {
  data: ExtensionsPageData | undefined;
  isLoading: boolean;
  isError: boolean;
  onOpenProvider: (providerId: string) => void;
  onRetryLoad?: (() => void) | undefined;
  selectedProviderId?: string | undefined;
  detailContent?: React.ReactNode | undefined;
  hasDetailRoute?: boolean | undefined;
  onInstallProvider: () => void;
  onInstallRecipe: () => void;
  onImportRegistry: () => void;
  onTrustPublisherKey: () => void;
  onExportExtensions: () => void;
  onToggleEnabled: (providerId: string, enabled: boolean) => void;
  /** Providers currently unreachable, with the classified cause; empty when all are reachable. */
  providerFailures?: ProviderUnreachableCauses;
  pendingProviderId?: string | undefined;
  isExporting?: boolean;
  exportError?: string | null;
  exportWarnings?: readonly string[];
  importWarnings?: readonly string[];
  updates?: ExtensionsUpdateState | undefined;
  /** Caller-supplied copy; each key falls back to the English default. */
  labels?: Partial<ExtensionsPageLabels> | undefined;
}

export interface ExtensionsPageLabels {
  readonly trustBadge: ProviderTrustBadgeLabels;
  readonly health: Readonly<Record<ExtensionsPageData['providers'][number]['health'], string>>;
  /** The full unreachable badge copy for a classified cause. */
  readonly unreachable: (cause: NetworkCause) => string;
  readonly enabled: string;
  readonly disabled: string;
  readonly recipeSuffix: string;
  readonly unavailableOnWebSuffix: string;
  readonly toggleProvider: (name: string, enabled: boolean) => string;
  readonly exportFailedTitle: string;
  readonly exportedWithWarningsTitle: string;
  readonly importFinishedWithWarningsTitle: string;
  readonly installedProviders: string;
  readonly recipeUnavailableOnWeb: string;
  readonly sourceUrl: string;
  readonly version: string;
  readonly capabilities: string;
  readonly languages: string;
  readonly capabilityCount: (count: number) => string;
  readonly noLanguagesDeclared: string;
  readonly providerSettingsAndOperations: string;
  readonly disableProvider: string;
  readonly enableProvider: string;
  readonly viewSource: string;
  readonly providerDetailsHint: string;
  readonly exporting: string;
  readonly exportExtensions: string;
  readonly importedRegistries: string;
  readonly registriesDescription: string;
  readonly providerCountLoading: string;
  readonly providerCount: (count: number) => string;
  readonly addSource: string;
  readonly addSourceDescription: string;
  readonly retry: string;
  readonly emptyNoProviderTitle: string;
  readonly emptyNoProviderDescription: string;
  readonly fromUrl: string;
  readonly installRecipe: string;
  readonly importRegistry: string;
  readonly trustPublisherKey: string;
  readonly chooseProviderPrompt: string;
  readonly loadErrorTitle: string;
  readonly loadErrorMessage: string;
  readonly extensionsTitle: string;
  readonly thirdPartyWarning: string;
  readonly installProvider: string;
  readonly updateAvailable: string;
  readonly checkForUpdates: string;
  readonly checkingForUpdates: string;
  readonly updateToVersion: (version: string) => string;
  readonly reviewUpdate: string;
  readonly updatingProvider: string;
  readonly updateFailedTitle: string;
  readonly updateCheckFailedTitle: string;
  readonly updateReviewReasons: Readonly<Record<ProviderUpdateReviewReason, string>>;
  readonly permissionLabel: (key: string) => string;
  readonly contentFlagNames: ContentFlagNames;
  readonly updateCheckSummary: Readonly<Record<ExtensionsUpdateCheckSummary, string>>;
}

export const DEFAULT_EXTENSIONS_PAGE_LABELS: ExtensionsPageLabels = {
  trustBadge: DEFAULT_PROVIDER_TRUST_BADGE_LABELS,
  health: {
    ok: 'Healthy',
    degraded: 'Degraded',
    broken: 'Broken',
    unknown: 'Unknown',
  },
  unreachable: (cause) => `Unreachable: ${networkCausePhrase(cause)}`,
  enabled: 'Enabled',
  disabled: 'Disabled',
  recipeSuffix: 'Recipe',
  unavailableOnWebSuffix: 'Unavailable on web',
  toggleProvider: (name, enabled) => `${enabled ? 'Disable' : 'Enable'} ${name}`,
  exportFailedTitle: 'Export failed',
  exportedWithWarningsTitle: 'Exported with warnings',
  importFinishedWithWarningsTitle: 'Import finished with warnings',
  installedProviders: 'Installed providers',
  recipeUnavailableOnWeb: 'Desktop only',
  sourceUrl: 'Source URL',
  version: 'Version',
  capabilities: 'Capabilities',
  languages: 'Languages',
  capabilityCount: (count) => `${count} declared`,
  noLanguagesDeclared: 'No languages declared',
  providerSettingsAndOperations: 'Provider settings and operations',
  disableProvider: 'Disable provider',
  enableProvider: 'Enable provider',
  viewSource: 'View source',
  providerDetailsHint:
    'Provider settings, update checks and uninstall are available in provider details.',
  exporting: 'Exporting…',
  exportExtensions: 'Export extensions',
  importedRegistries: 'Imported registries',
  registriesDescription:
    'Registry documents saved on this device. Their entries are not installed; install a provider from its manifest URL to use it.',
  providerCountLoading: 'Installed providers',
  providerCount: (count) => (count === 1 ? '1 installed provider' : `${count} installed providers`),
  addSource: 'Add source',
  addSourceDescription: 'Choose how to add a trusted provider source or trust a publisher key.',
  retry: 'Retry',
  emptyNoProviderTitle: 'No provider installed',
  emptyNoProviderDescription: 'Install a provider to start discovering and reading manga.',
  fromUrl: 'From a URL',
  installRecipe: 'Install a recipe',
  importRegistry: 'Import a registry',
  trustPublisherKey: 'Trust a publisher key',
  chooseProviderPrompt:
    'Choose a provider to review its source, version, capabilities, languages and status.',
  loadErrorTitle: 'Could not load extensions',
  loadErrorMessage: 'Installed providers failed to load. Try again in a moment.',
  extensionsTitle: 'Extensions',
  thirdPartyWarning: 'Sources run third-party code. Only add sources you trust.',
  installProvider: 'Install provider',
  updateAvailable: 'Update available',
  checkForUpdates: 'Check for updates',
  checkingForUpdates: 'Checking…',
  updateToVersion: (version) => `Update to v${version}`,
  reviewUpdate: 'Review update',
  updatingProvider: 'Updating…',
  updateFailedTitle: 'Update failed',
  updateCheckFailedTitle: 'Update check failed',
  updateReviewReasons: DEFAULT_UPDATE_REVIEW_REASON_LABELS,
  permissionLabel: defaultPermissionLabel,
  contentFlagNames: { nsfw: 'NSFW', suggestive: 'Suggestive', violence: 'Violence' },
  updateCheckSummary: {
    'up-to-date': 'All providers are up to date.',
    'not-offered': 'No updates found. Some sources get no updates on this device right now.',
    available: 'Updates are available.',
    partial: 'Some providers could not be checked.',
    failed: 'Could not check any provider for updates.',
    nothing: 'No installed provider records a manifest URL to check.',
    offline: 'You are offline. Check again when you reconnect.',
  },
};

function healthBadgeVariant(
  health: ExtensionsPageData['providers'][number]['health'],
): 'soft' | 'destructive' | 'outline' {
  if (health === 'broken') return 'destructive';
  if (health === 'degraded') return 'outline';
  return 'soft';
}

function WarningAlert({ title, warnings }: { title: string; warnings: readonly string[] }) {
  if (warnings.length === 0) return null;
  return (
    <Alert>
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <ul className="list-disc pl-5">
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

function ExportFeedback({
  exportError,
  exportWarnings,
  importWarnings,
  labels,
}: {
  exportError: string | null;
  exportWarnings: readonly string[];
  importWarnings: readonly string[];
  labels: ExtensionsPageLabels;
}) {
  return (
    <>
      {exportError !== null ? (
        <Alert variant="destructive">
          <AlertTitle>{labels.exportFailedTitle}</AlertTitle>
          <AlertDescription>{exportError}</AlertDescription>
        </Alert>
      ) : null}
      <WarningAlert title={labels.exportedWithWarningsTitle} warnings={exportWarnings} />
      <WarningAlert title={labels.importFinishedWithWarningsTitle} warnings={importWarnings} />
    </>
  );
}

function ProviderNavigation({
  providers,
  providerFailures,
  pendingProviderId,
  selectedProviderId,
  onOpenProvider,
  onToggleEnabled,
  updates,
  labels,
}: {
  providers: readonly InstalledProviderSummary[];
  providerFailures: ProviderUnreachableCauses;
  pendingProviderId: string | undefined;
  selectedProviderId: string | undefined;
  updates: ExtensionsUpdateState | undefined;
  onOpenProvider: (providerId: string) => void;
  onToggleEnabled: (providerId: string, enabled: boolean) => void;
  labels: ExtensionsPageLabels;
}) {
  return (
    <nav aria-label={labels.installedProviders} className="min-w-0">
      <NavList>
        {providers.map((provider) => (
          <ListRow
            as="li"
            key={provider.id}
            tone="nav"
            padding="none"
            {...(selectedProviderId === provider.id ? { 'data-current': '' } : {})}
          >
            <div className="flex w-full min-w-0 flex-1 items-center gap-2">
              <button
                type="button"
                aria-current={selectedProviderId === provider.id ? 'page' : undefined}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-control text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => onOpenProvider(provider.id)}
              >
                <Puzzle aria-hidden className="size-5 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="type-label min-w-0 truncate">{provider.name}</span>
                  <span className="type-meta min-w-0 truncate text-muted-foreground">
                    v{provider.version} · {provider.enabled ? labels.enabled : labels.disabled}
                    {provider.isRecipe ? ` · ${labels.recipeSuffix}` : ''}
                    {provider.recipeWebBlocked ? ` · ${labels.unavailableOnWebSuffix}` : ''}
                  </span>
                  <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <Badge variant={healthBadgeVariant(provider.health)}>
                      {labels.health[provider.health]}
                    </Badge>
                    <ProviderTrustBadge trust={provider.trust} labels={labels.trustBadge} />
                    {updates?.checks[provider.id]?.status === 'available' ? (
                      <Badge variant="soft">{labels.updateAvailable}</Badge>
                    ) : null}
                    {providerFailures[provider.id] !== undefined ? (
                      <Badge variant="destructive">
                        {labels.unreachable(providerFailures[provider.id]!)}
                      </Badge>
                    ) : null}
                  </span>
                </span>
              </button>
              <Switch
                checked={provider.enabled}
                disabled={pendingProviderId === provider.id || provider.health === 'broken'}
                aria-label={labels.toggleProvider(provider.name, provider.enabled)}
                onCheckedChange={(enabled) => onToggleEnabled(provider.id, enabled)}
              />
            </div>
          </ListRow>
        ))}
      </NavList>
    </nav>
  );
}

function ProviderUpdateAction({
  providerId,
  updates,
  labels,
}: {
  providerId: string;
  updates: ExtensionsUpdateState | undefined;
  labels: ExtensionsPageLabels;
}) {
  const check = updates?.checks[providerId];
  if (updates === undefined || check?.status !== 'available') return null;
  const applying = updates.applyingProviderId;
  return (
    <div className="flex flex-col items-start gap-2">
      {check.requiresConfirmation ? (
        <>
          <UpdateReviewList
            check={check}
            reasonLabels={labels.updateReviewReasons}
            permissionLabel={labels.permissionLabel}
            contentFlagNames={labels.contentFlagNames}
          />
          <Button type="button" onClick={() => updates.onReviewUpdate(providerId)}>
            {labels.reviewUpdate}
          </Button>
        </>
      ) : (
        <Button
          type="button"
          disabled={applying !== undefined}
          onClick={() => updates.onApplyUpdate(providerId)}
        >
          {applying === providerId
            ? labels.updatingProvider
            : labels.updateToVersion(check.remoteVersion ?? '')}
        </Button>
      )}
    </div>
  );
}

function ExtensionsProviderDetail({
  provider,
  unreachableCause,
  isPending,
  onOpenProvider,
  onToggleEnabled,
  updates,
  labels,
}: {
  updates: ExtensionsUpdateState | undefined;
  provider: InstalledProviderSummary;
  unreachableCause: NetworkCause | undefined;
  isPending: boolean;
  onOpenProvider: (providerId: string) => void;
  onToggleEnabled: (providerId: string, enabled: boolean) => void;
  labels: ExtensionsPageLabels;
}) {
  return (
    <Card className="min-w-0" data-testid="provider-detail-summary">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle level={2}>{provider.name}</CardTitle>
            <CardDescription>
              {provider.id} · v{provider.version}
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge variant={provider.enabled ? 'soft' : 'outline'}>
              {provider.enabled ? labels.enabled : labels.disabled}
            </Badge>
            <Badge variant={healthBadgeVariant(provider.health)}>
              {labels.health[provider.health]}
            </Badge>
            <ProviderTrustBadge trust={provider.trust} labels={labels.trustBadge} />
            {unreachableCause === undefined ? null : (
              <Badge variant="destructive">{labels.unreachable(unreachableCause)}</Badge>
            )}
            {provider.recipeWebBlocked ? (
              <Badge variant="destructive">
                {provider.webApprovalExpired === true
                  ? labels.unavailableOnWebSuffix
                  : labels.recipeUnavailableOnWeb}
              </Badge>
            ) : null}
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-muted-foreground">{labels.sourceUrl}</dt>
            <dd className="break-all">{provider.sourceUrl}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">{labels.version}</dt>
            <dd>{provider.version}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">{labels.capabilities}</dt>
            <dd>{labels.capabilityCount(provider.capabilityCount)}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">{labels.languages}</dt>
            <dd>{provider.languages.join(', ') || labels.noLanguagesDeclared}</dd>
          </div>
        </dl>
        <ProviderUpdateAction providerId={provider.id} updates={updates} labels={labels} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => onOpenProvider(provider.id)}>
            {labels.providerSettingsAndOperations}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={isPending || provider.health === 'broken'}
            onClick={() => onToggleEnabled(provider.id, !provider.enabled)}
          >
            {provider.enabled ? labels.disableProvider : labels.enableProvider}
          </Button>
          <a
            href={provider.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className={cn(buttonVariants.ghost, buttonSizes.sm, 'text-muted-foreground')}
          >
            {labels.viewSource} <ExternalLink aria-hidden />
          </a>
        </div>
        <p className="text-sm text-muted-foreground">{labels.providerDetailsHint}</p>
      </CardContent>
    </Card>
  );
}

/**
 * Master-detail split from an 840px container width (proposal §3.5); one column below it. From
 * 1200px the detail, which holds the content, takes two parts of three.
 */
const MASTER_DETAIL_CLASSES =
  'grid min-w-0 gap-6 @min-[840px]:grid-cols-2 @min-[1200px]:grid-cols-3';
const DETAIL_CLASSES = 'min-w-0 @min-[1200px]:col-span-2';

const NO_PROVIDER_FAILURES: ProviderUnreachableCauses = {};
const NO_WARNINGS: readonly string[] = [];

function ProviderGridSkeleton({ labels }: { labels: ExtensionsPageLabels }) {
  return (
    <section
      aria-label={labels.installedProviders}
      aria-busy="true"
      className={MASTER_DETAIL_CLASSES}
    >
      {[0, 1].map((index) => (
        <div className={index === 0 ? 'min-w-0' : DETAIL_CLASSES} key={index}>
          <Card aria-hidden="true">
            <CardHeader className="flex flex-col gap-3">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-4 w-28" />
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
            </CardContent>
          </Card>
        </div>
      ))}
    </section>
  );
}

function RegistryList({
  registries,
  hasProviders,
  isExporting,
  onExportExtensions,
  labels,
}: {
  registries: readonly ExtensionRegistryEntry[];
  hasProviders: boolean;
  isExporting: boolean;
  onExportExtensions: () => void;
  labels: ExtensionsPageLabels;
}) {
  if (registries.length === 0 && !hasProviders) return null;
  const exportButton = hasProviders ? (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      onClick={onExportExtensions}
      disabled={isExporting}
    >
      {isExporting ? labels.exporting : labels.exportExtensions}
    </Button>
  ) : null;
  if (registries.length === 0) {
    return <div className="flex justify-end">{exportButton}</div>;
  }
  return (
    <section aria-label={labels.importedRegistries} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="type-heading">{labels.importedRegistries}</h2>
          <p className="text-sm text-muted-foreground">{labels.registriesDescription}</p>
        </div>
        {exportButton}
      </div>
      <ul className="flex flex-col gap-2">
        {registries.map((registry) => (
          <ListRow
            as="li"
            key={registry.registryUrl}
            tone="outline"
            padding="md"
            data-testid="registry-row"
          >
            <p className="font-medium">{registry.name}</p>
            <p className="break-all text-sm text-muted-foreground">{registry.registryUrl}</p>
            {registry.description !== undefined ? (
              <p className="text-sm text-muted-foreground">{registry.description}</p>
            ) : null}
          </ListRow>
        ))}
      </ul>
    </section>
  );
}

function providerCountDescription(
  isLoading: boolean,
  providerCount: number,
  labels: ExtensionsPageLabels,
): string {
  if (isLoading) return labels.providerCountLoading;
  return labels.providerCount(providerCount);
}

/** The one primary add-source entry (proposal §3.5): URL, recipe, registry and key trust flows. */
function AddSourceMenu({
  onInstallProvider,
  onInstallRecipe,
  onImportRegistry,
  onTrustPublisherKey,
  labels,
}: Pick<
  ExtensionsPageProps,
  'onInstallProvider' | 'onInstallRecipe' | 'onImportRegistry' | 'onTrustPublisherKey'
> & { labels: ExtensionsPageLabels }) {
  return (
    <ActionMenu
      label={labels.addSource}
      description={labels.addSourceDescription}
      trigger={
        <Button type="button">
          {labels.addSource} <ChevronDown aria-hidden />
        </Button>
      }
      items={[
        { value: 'url', label: labels.fromUrl, icon: <Link /> },
        { value: 'recipe', label: labels.installRecipe, icon: <FileBraces /> },
        { value: 'registry', label: labels.importRegistry, icon: <LibraryBig /> },
        { value: 'key', label: labels.trustPublisherKey, icon: <KeyRound /> },
      ]}
      onAction={(value) => {
        if (value === 'url') onInstallProvider();
        if (value === 'recipe') onInstallRecipe();
        if (value === 'registry') onImportRegistry();
        if (value === 'key') onTrustPublisherKey();
      }}
    />
  );
}

/** The right master-detail column: routed detail, selected summary, or the choose prompt. */
function ProviderDetailPane({
  providers,
  providerFailures,
  pendingProviderId,
  selectedProviderId,
  detailContent,
  onOpenProvider,
  onToggleEnabled,
  updates,
  labels,
}: {
  updates: ExtensionsUpdateState | undefined;
  providers: readonly InstalledProviderSummary[];
  providerFailures: ProviderUnreachableCauses;
  pendingProviderId: string | undefined;
  selectedProviderId: string | undefined;
  detailContent: React.ReactNode | undefined;
  onOpenProvider: (providerId: string) => void;
  onToggleEnabled: (providerId: string, enabled: boolean) => void;
  labels: ExtensionsPageLabels;
}) {
  if (detailContent !== undefined) return <div className={DETAIL_CLASSES}>{detailContent}</div>;
  const selected =
    selectedProviderId === undefined
      ? undefined
      : providers.find((item) => item.id === selectedProviderId);
  if (selected === undefined) {
    return (
      <div className={cn(DETAIL_CLASSES, 'hidden @min-[840px]:block')}>
        <Card>
          <CardContent className="flex w-full items-center justify-center p-6 text-center">
            <p className="text-sm text-muted-foreground">{labels.chooseProviderPrompt}</p>
          </CardContent>
        </Card>
      </div>
    );
  }
  return (
    <div className={cn(DETAIL_CLASSES, 'hidden @min-[840px]:block')}>
      <ExtensionsProviderDetail
        provider={selected}
        unreachableCause={providerFailures[selected.id]}
        isPending={pendingProviderId === selected.id}
        onOpenProvider={onOpenProvider}
        onToggleEnabled={onToggleEnabled}
        updates={updates}
        labels={labels}
      />
    </div>
  );
}

function ExtensionsLoadError({
  onRetryLoad,
  labels,
}: {
  onRetryLoad: (() => void) | undefined;
  labels: ExtensionsPageLabels;
}) {
  return (
    <ErrorState
      title={labels.loadErrorTitle}
      message={labels.loadErrorMessage}
      labels={{ retry: labels.retry }}
      {...(onRetryLoad === undefined ? {} : { onRetry: onRetryLoad })}
    />
  );
}

/** The loaded master-detail grid; renders nothing while loading, on error, or with no providers. */
function MasterDetailSection({
  isLoading,
  isError,
  providers,
  providerFailures,
  pendingProviderId,
  selectedProviderId,
  detailContent,
  hasDetailRoute,
  onOpenProvider,
  onToggleEnabled,
  updates,
  labels,
}: {
  updates: ExtensionsUpdateState | undefined;
  isLoading: boolean;
  isError: boolean;
  providers: readonly InstalledProviderSummary[];
  providerFailures: ProviderUnreachableCauses;
  pendingProviderId: string | undefined;
  selectedProviderId: string | undefined;
  detailContent: React.ReactNode | undefined;
  hasDetailRoute: boolean;
  onOpenProvider: (providerId: string) => void;
  onToggleEnabled: (providerId: string, enabled: boolean) => void;
  labels: ExtensionsPageLabels;
}) {
  if (isLoading || isError || providers.length === 0) return null;
  return (
    <div className={MASTER_DETAIL_CLASSES} data-testid="extensions-master-detail">
      <div className={cn('column-sticky min-w-0', hasDetailRoute && 'hidden @min-[840px]:block')}>
        <ProviderNavigation
          providers={providers}
          providerFailures={providerFailures}
          pendingProviderId={pendingProviderId}
          selectedProviderId={selectedProviderId}
          onOpenProvider={onOpenProvider}
          onToggleEnabled={onToggleEnabled}
          updates={updates}
          labels={labels}
        />
      </div>
      <ProviderDetailPane
        providers={providers}
        providerFailures={providerFailures}
        pendingProviderId={pendingProviderId}
        selectedProviderId={selectedProviderId}
        detailContent={detailContent}
        onOpenProvider={onOpenProvider}
        onToggleEnabled={onToggleEnabled}
        updates={updates}
        labels={labels}
      />
    </div>
  );
}

function RegistriesSection({
  isLoading,
  isError,
  registries,
  hasProviders,
  isExporting,
  onExportExtensions,
  labels,
}: {
  isLoading: boolean;
  isError: boolean;
  registries: readonly ExtensionRegistryEntry[];
  hasProviders: boolean;
  isExporting: boolean;
  onExportExtensions: () => void;
  labels: ExtensionsPageLabels;
}) {
  if (isLoading || isError) return null;
  return (
    <RegistryList
      registries={registries}
      hasProviders={hasProviders}
      isExporting={isExporting}
      onExportExtensions={onExportExtensions}
      labels={labels}
    />
  );
}

/** Always mounted, so screen readers hear the result of a manual check. */
function UpdateCheckStatus({
  updates,
  labels,
}: {
  updates: ExtensionsUpdateState;
  labels: ExtensionsPageLabels;
}) {
  const summary = updates.isChecking ? null : updates.checkSummary;
  return (
    <output
      aria-live="polite"
      className={summary ? 'block text-sm text-muted-foreground' : 'sr-only'}
    >
      {summary ? labels.updateCheckSummary[summary] : ''}
    </output>
  );
}

function ExtensionsHubHeader({
  isLoading,
  providerCount,
  updates,
  onInstallProvider,
  onInstallRecipe,
  onImportRegistry,
  onTrustPublisherKey,
  labels,
}: {
  isLoading: boolean;
  providerCount: number;
  updates: ExtensionsUpdateState | undefined;
  onInstallProvider: () => void;
  onInstallRecipe: (() => void) | undefined;
  onImportRegistry: (() => void) | undefined;
  onTrustPublisherKey: (() => void) | undefined;
  labels: ExtensionsPageLabels;
}) {
  return (
    <PageHeader
      title={labels.extensionsTitle}
      description={providerCountDescription(isLoading, providerCount, labels)}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {updates !== undefined && providerCount > 0 ? (
            <Button
              type="button"
              variant="secondary"
              onClick={updates.onCheckAll}
              disabled={updates.isChecking || updates.checkSummary === 'offline'}
            >
              {updates.isChecking ? labels.checkingForUpdates : labels.checkForUpdates}
            </Button>
          ) : null}
          <AddSourceMenu
            onInstallProvider={onInstallProvider}
            onInstallRecipe={onInstallRecipe}
            onImportRegistry={onImportRegistry}
            onTrustPublisherKey={onTrustPublisherKey}
            labels={labels}
          />
        </div>
      }
    />
  );
}

export function ExtensionsPage({
  data,
  isLoading,
  isError,
  onOpenProvider,
  selectedProviderId,
  detailContent,
  hasDetailRoute = false,
  onRetryLoad,
  onInstallProvider,
  onInstallRecipe,
  onImportRegistry,
  onTrustPublisherKey,
  onExportExtensions,
  onToggleEnabled,
  providerFailures = NO_PROVIDER_FAILURES,
  pendingProviderId,
  isExporting = false,
  exportError = null,
  exportWarnings = NO_WARNINGS,
  importWarnings = NO_WARNINGS,
  updates,
  labels,
}: ExtensionsPageProps) {
  const copy = withLabelDefaults(DEFAULT_EXTENSIONS_PAGE_LABELS, labels);
  const providers = data?.providers ?? [];
  const registries = data?.registries ?? [];
  const providerCount = providers.length;
  const showEmptyState = !isLoading && !isError && providerCount === 0;
  const hasDetail = detailContent !== undefined;

  return (
    <PageContainer>
      <section aria-label={copy.extensionsTitle} className="@container flex flex-col gap-6">
        {/* Split view: the leaf page owns the heading; the hub header would paint a second one. */}
        {hasDetail ? null : (
          <ExtensionsHubHeader
            isLoading={isLoading}
            providerCount={providerCount}
            updates={updates}
            onInstallProvider={onInstallProvider}
            onInstallRecipe={onInstallRecipe}
            onImportRegistry={onImportRegistry}
            onTrustPublisherKey={onTrustPublisherKey}
            labels={copy}
          />
        )}

        <ExportFeedback
          exportError={exportError}
          exportWarnings={exportWarnings}
          importWarnings={importWarnings}
          labels={copy}
        />

        {updates?.error ? (
          <Alert variant="destructive">
            <AlertTitle>
              {updates.errorKind === 'check' ? copy.updateCheckFailedTitle : copy.updateFailedTitle}
            </AlertTitle>
            <AlertDescription>{updates.error}</AlertDescription>
          </Alert>
        ) : null}

        {hasDetail ? null : (
          <p className="-mt-4 text-sm text-muted-foreground">{copy.thirdPartyWarning}</p>
        )}

        {updates !== undefined ? <UpdateCheckStatus updates={updates} labels={copy} /> : null}

        {isLoading ? <ProviderGridSkeleton labels={copy} /> : null}

        {isError ? <ExtensionsLoadError onRetryLoad={onRetryLoad} labels={copy} /> : null}

        {showEmptyState ? (
          <EmptyState
            type="no-provider"
            title={copy.emptyNoProviderTitle}
            description={copy.emptyNoProviderDescription}
            action={{ label: copy.installProvider, onClick: onInstallProvider }}
          />
        ) : null}

        <MasterDetailSection
          isLoading={isLoading}
          isError={isError}
          providers={providers}
          providerFailures={providerFailures}
          pendingProviderId={pendingProviderId}
          selectedProviderId={selectedProviderId}
          detailContent={detailContent}
          hasDetailRoute={hasDetailRoute}
          onOpenProvider={onOpenProvider}
          onToggleEnabled={onToggleEnabled}
          updates={updates}
          labels={copy}
        />

        <RegistriesSection
          isLoading={isLoading}
          isError={isError}
          registries={registries}
          hasProviders={providerCount > 0}
          isExporting={isExporting}
          onExportExtensions={onExportExtensions}
          labels={copy}
        />
      </section>
    </PageContainer>
  );
}
