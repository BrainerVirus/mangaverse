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
import { ProviderTrustBadge } from './ProviderTrustNotice.js';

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
}

function healthBadgeVariant(
  health: ExtensionsPageData['providers'][number]['health'],
): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (health === 'broken') return 'destructive';
  if (health === 'degraded') return 'outline';
  return 'secondary';
}

function healthLabel(health: ExtensionsPageData['providers'][number]['health']): string {
  if (health === 'broken') return 'Broken';
  if (health === 'degraded') return 'Degraded';
  if (health === 'unknown') return 'Unknown';
  return 'Healthy';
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
}: {
  exportError: string | null;
  exportWarnings: readonly string[];
  importWarnings: readonly string[];
}) {
  return (
    <>
      {exportError !== null ? (
        <Alert variant="destructive">
          <AlertTitle>Export failed</AlertTitle>
          <AlertDescription>{exportError}</AlertDescription>
        </Alert>
      ) : null}
      <WarningAlert title="Exported with warnings" warnings={exportWarnings} />
      <WarningAlert title="Import finished with warnings" warnings={importWarnings} />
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
}: {
  providers: readonly InstalledProviderSummary[];
  providerFailures: ProviderUnreachableCauses;
  pendingProviderId: string | undefined;
  selectedProviderId: string | undefined;
  onOpenProvider: (providerId: string) => void;
  onToggleEnabled: (providerId: string, enabled: boolean) => void;
}) {
  return (
    <nav aria-label="Installed providers" className="min-w-0">
      <NavList>
        {providers.map((provider) => (
          <ListRow
            as="li"
            key={provider.id}
            tone="nav"
            padding="none"
            {...(selectedProviderId === provider.id ? { 'data-current': '' } : {})}
          >
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                aria-current={selectedProviderId === provider.id ? 'page' : undefined}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-control text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => onOpenProvider(provider.id)}
              >
                <Puzzle aria-hidden className="size-5 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="type-label min-w-0 truncate">{provider.name}</span>
                  <span className="type-meta min-w-0 truncate text-muted-foreground">
                    v{provider.version} · {provider.enabled ? 'Enabled' : 'Disabled'}
                    {provider.isRecipe ? ' · Recipe' : ''}
                    {provider.recipeWebBlocked ? ' · Unavailable on web' : ''}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <Badge variant={healthBadgeVariant(provider.health)}>
                    {healthLabel(provider.health)}
                  </Badge>
                  <ProviderTrustBadge trust={provider.trust} />
                  {providerFailures[provider.id] !== undefined ? (
                    <Badge variant="destructive">
                      Unreachable: {networkCausePhrase(providerFailures[provider.id]!)}
                    </Badge>
                  ) : null}
                </span>
              </button>
              <Switch
                checked={provider.enabled}
                disabled={pendingProviderId === provider.id || provider.health === 'broken'}
                aria-label={`${provider.enabled ? 'Disable' : 'Enable'} ${provider.name}`}
                onCheckedChange={(enabled) => onToggleEnabled(provider.id, enabled)}
              />
            </div>
          </ListRow>
        ))}
      </NavList>
    </nav>
  );
}

function ExtensionsProviderDetail({
  provider,
  unreachableCause,
  isPending,
  onOpenProvider,
  onToggleEnabled,
}: {
  provider: InstalledProviderSummary;
  unreachableCause: NetworkCause | undefined;
  isPending: boolean;
  onOpenProvider: (providerId: string) => void;
  onToggleEnabled: (providerId: string, enabled: boolean) => void;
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
            <Badge variant={provider.enabled ? 'default' : 'outline'}>
              {provider.enabled ? 'Enabled' : 'Disabled'}
            </Badge>
            <Badge variant={healthBadgeVariant(provider.health)}>
              {healthLabel(provider.health)}
            </Badge>
            <ProviderTrustBadge trust={provider.trust} />
            {unreachableCause === undefined ? null : (
              <Badge variant="destructive">
                Unreachable: {networkCausePhrase(unreachableCause)}
              </Badge>
            )}
            {provider.recipeWebBlocked ? (
              <Badge variant="destructive">Recipe unavailable on web</Badge>
            ) : null}
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-muted-foreground">Source URL</dt>
            <dd className="break-all">{provider.sourceUrl}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">Version</dt>
            <dd>{provider.version}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">Capabilities</dt>
            <dd>{provider.capabilityCount} declared</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">Languages</dt>
            <dd>{provider.languages.join(', ') || 'No languages declared'}</dd>
          </div>
        </dl>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => onOpenProvider(provider.id)}>
            Provider settings and operations
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={isPending || provider.health === 'broken'}
            onClick={() => onToggleEnabled(provider.id, !provider.enabled)}
          >
            {provider.enabled ? 'Disable provider' : 'Enable provider'}
          </Button>
          <a
            href={provider.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className={cn(buttonVariants.ghost, buttonSizes.sm, 'text-muted-foreground')}
          >
            View source <ExternalLink aria-hidden />
          </a>
        </div>
        <p className="text-sm text-muted-foreground">
          Provider settings, update checks and uninstall are available in provider details.
        </p>
      </CardContent>
    </Card>
  );
}

/** Master-detail split from an 840px container width (proposal §3.5); one column below it. */
const MASTER_DETAIL_CLASSES = 'grid min-w-0 gap-6 @min-[840px]:grid-cols-2';

const NO_PROVIDER_FAILURES: ProviderUnreachableCauses = {};
const NO_WARNINGS: readonly string[] = [];

function ProviderGridSkeleton() {
  return (
    <section aria-label="Installed providers" aria-busy="true" className={MASTER_DETAIL_CLASSES}>
      {[0, 1].map((index) => (
        <Card className="min-w-0" aria-hidden="true" key={index}>
          <CardHeader className="flex flex-col gap-3">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-4 w-28" />
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
          </CardContent>
        </Card>
      ))}
    </section>
  );
}

function RegistryList({
  registries,
  hasProviders,
  isExporting,
  onExportExtensions,
}: {
  registries: readonly ExtensionRegistryEntry[];
  hasProviders: boolean;
  isExporting: boolean;
  onExportExtensions: () => void;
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
      {isExporting ? 'Exporting…' : 'Export extensions'}
    </Button>
  ) : null;
  if (registries.length === 0) {
    return <div className="flex justify-end">{exportButton}</div>;
  }
  return (
    <section aria-label="Imported registries" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="type-heading">Imported registries</h2>
          <p className="text-sm text-muted-foreground">
            Registry documents saved on this device. Their entries are not installed; install a
            provider from its manifest URL to use it.
          </p>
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

function providerCountDescription(isLoading: boolean, providerCount: number): string {
  if (isLoading) return 'Installed providers';
  return providerCount === 1 ? '1 installed provider' : `${providerCount} installed providers`;
}

/** The one primary add-source entry (proposal §3.5): URL, recipe, registry and key trust flows. */
function AddSourceMenu({
  onInstallProvider,
  onInstallRecipe,
  onImportRegistry,
  onTrustPublisherKey,
}: Pick<
  ExtensionsPageProps,
  'onInstallProvider' | 'onInstallRecipe' | 'onImportRegistry' | 'onTrustPublisherKey'
>) {
  return (
    <ActionMenu
      label="Add source"
      description="Choose how to add a trusted provider source or trust a publisher key."
      trigger={
        <Button type="button">
          Add source <ChevronDown aria-hidden />
        </Button>
      }
      items={[
        { value: 'url', label: 'From a URL', icon: <Link /> },
        { value: 'recipe', label: 'Install a recipe', icon: <FileBraces /> },
        { value: 'registry', label: 'Import a registry', icon: <LibraryBig /> },
        { value: 'key', label: 'Trust a publisher key', icon: <KeyRound /> },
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
}: {
  providers: readonly InstalledProviderSummary[];
  providerFailures: ProviderUnreachableCauses;
  pendingProviderId: string | undefined;
  selectedProviderId: string | undefined;
  detailContent: React.ReactNode | undefined;
  onOpenProvider: (providerId: string) => void;
  onToggleEnabled: (providerId: string, enabled: boolean) => void;
}) {
  if (detailContent !== undefined) return <div className="min-w-0">{detailContent}</div>;
  const selected =
    selectedProviderId === undefined
      ? undefined
      : providers.find((item) => item.id === selectedProviderId);
  if (selected === undefined) {
    return (
      <Card className="hidden min-w-0 @min-[840px]:flex">
        <CardContent className="flex w-full items-center justify-center p-6 text-center">
          <p className="text-sm text-muted-foreground">
            Choose a provider to review its source, version, capabilities, languages and status.
          </p>
        </CardContent>
      </Card>
    );
  }
  return (
    <div className="hidden min-w-0 @min-[840px]:block">
      <ExtensionsProviderDetail
        provider={selected}
        unreachableCause={providerFailures[selected.id]}
        isPending={pendingProviderId === selected.id}
        onOpenProvider={onOpenProvider}
        onToggleEnabled={onToggleEnabled}
      />
    </div>
  );
}

function ExtensionsLoadError({ onRetryLoad }: { onRetryLoad: (() => void) | undefined }) {
  return (
    <ErrorState
      title="Could not load extensions"
      message="Installed providers failed to load. Try again in a moment."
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
}: {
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
}) {
  if (isLoading || isError || providers.length === 0) return null;
  return (
    <div className={MASTER_DETAIL_CLASSES} data-testid="extensions-master-detail">
      <div className={hasDetailRoute ? 'hidden min-w-0 @min-[840px]:block' : 'min-w-0'}>
        <ProviderNavigation
          providers={providers}
          providerFailures={providerFailures}
          pendingProviderId={pendingProviderId}
          selectedProviderId={selectedProviderId}
          onOpenProvider={onOpenProvider}
          onToggleEnabled={onToggleEnabled}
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
}: {
  isLoading: boolean;
  isError: boolean;
  registries: readonly ExtensionRegistryEntry[];
  hasProviders: boolean;
  isExporting: boolean;
  onExportExtensions: () => void;
}) {
  if (isLoading || isError) return null;
  return (
    <RegistryList
      registries={registries}
      hasProviders={hasProviders}
      isExporting={isExporting}
      onExportExtensions={onExportExtensions}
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
}: ExtensionsPageProps) {
  const providers = data?.providers ?? [];
  const registries = data?.registries ?? [];
  const providerCount = providers.length;
  const showEmptyState = !isLoading && !isError && providerCount === 0;

  return (
    <PageContainer>
      <section aria-label="Extensions" className="@container flex flex-col gap-6">
        <PageHeader
          title="Extensions"
          description={providerCountDescription(isLoading, providerCount)}
          actions={
            <AddSourceMenu
              onInstallProvider={onInstallProvider}
              onInstallRecipe={onInstallRecipe}
              onImportRegistry={onImportRegistry}
              onTrustPublisherKey={onTrustPublisherKey}
            />
          }
        />

        <ExportFeedback
          exportError={exportError}
          exportWarnings={exportWarnings}
          importWarnings={importWarnings}
        />

        <p className="-mt-4 text-sm text-muted-foreground">
          Sources run third-party code. Only add sources you trust.
        </p>

        {isLoading ? <ProviderGridSkeleton /> : null}

        {isError ? <ExtensionsLoadError onRetryLoad={onRetryLoad} /> : null}

        {showEmptyState ? (
          <EmptyState
            type="no-provider"
            action={{ label: 'Install provider', onClick: onInstallProvider }}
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
        />

        <RegistriesSection
          isLoading={isLoading}
          isError={isError}
          registries={registries}
          hasProviders={providerCount > 0}
          isExporting={isExporting}
          onExportExtensions={onExportExtensions}
        />
      </section>
    </PageContainer>
  );
}
