import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DividedList,
  DividedRow,
  EmptyState,
  ErrorState,
  ListRow,
  LoadingState,
  Skeleton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSection,
  Switch,
  PageContainer,
  PageHeader,
  buttonSizes,
  buttonVariants,
  cn,
  useStateReducer,
} from '@app/design-system';
import type {
  ExtensionLogCounts,
  ExtensionLogEntry,
  ExtensionLogLevel,
  ProviderHealthCheckReasonCode,
  ProviderHealthCheckReasonParams,
  ProviderHealthCheckReport,
  ProviderHealthCheckStatus,
  ProviderHealthStatus,
  ProviderUpdateCheck,
  ProviderUpdateStatus,
} from '../core/index.js';
import type {
  ContentSelection,
  ExtensionInstallWarning,
  NetworkCause,
  ProviderCapabilityKey,
  ProviderPermission,
  ProviderSettingsValues,
} from '@app/shared';
import { networkCausePhrase } from '@app/shared';
import { ExternalLink } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { downloadJson } from '../download-json.js';
import type { ProviderDetailData } from '../types.js';
import {
  DEFAULT_PROVIDER_SETTINGS_FORM_LABELS,
  ProviderSettingsForm,
  type ProviderSettingsFormLabels,
  type ProviderSettingsFormProps,
} from './ProviderSettingsForm.js';
import {
  DEFAULT_PROVIDER_TRUST_BADGE_LABELS,
  DEFAULT_PROVIDER_TRUST_NOTICE_LABELS,
  ProviderTrustBadge,
  ProviderTrustNotice,
  type ProviderTrustActions,
  type ProviderTrustBadgeLabels,
  type ProviderTrustNoticeLabels,
} from './ProviderTrustNotice.js';
import { withLabelDefaults } from './label-defaults.js';

export type ActivityLevelFilter = 'all' | ExtensionLogLevel;

export interface ProviderActivityState {
  readonly logs: readonly ExtensionLogEntry[] | null;
  readonly counts: ExtensionLogCounts;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly level: ActivityLevelFilter;
  readonly onLevelChange: (level: ActivityLevelFilter) => void;
  readonly onClear: () => void;
  readonly isClearing: boolean;
}

export interface ProviderHealthState {
  readonly report: ProviderHealthCheckReport | null;
  readonly isChecking: boolean;
  readonly error: string | null;
  readonly canRunNetworkCheck: boolean;
  readonly includeNetwork: boolean;
  readonly onIncludeNetworkChange: (enabled: boolean) => void;
  readonly onRun: () => void;
  readonly onCancel?: () => void;
  readonly lastCheckedAt: string | null;
}

export interface ProviderUpdateState {
  readonly check: ProviderUpdateCheck | null;
  readonly isChecking: boolean;
  readonly error: string | null;
  readonly onCheck: () => void;
  readonly onApply: () => void;
  readonly isApplying: boolean;
}

export type ProviderAffectedTitleStatus = 'failed' | 'skipped';

export interface ProviderAffectedTitle {
  readonly entryId: string;
  readonly mangaId: string;
  readonly title: string;
  readonly status?: ProviderAffectedTitleStatus;
  readonly reason?: string;
}

export interface ProviderAffectedTitlesState {
  readonly titles: readonly ProviderAffectedTitle[];
  readonly isLoading: boolean;
  readonly error: string | null;
  /** True when an update check failed or skipped titles on this provider. */
  readonly hasRecentFailures: boolean;
  readonly canChooseAnotherSource: boolean;
  readonly onChooseAnotherSource: (title: ProviderAffectedTitle) => void;
  readonly onManageProviders?: (() => void) | undefined;
  readonly onRetry?: (() => void) | undefined;
}

export interface ProviderDetailPageProps {
  providerId: string;
  data: ProviderDetailData | null | undefined;
  isLoading: boolean;
  isError: boolean;
  onBack?: () => void;
  onToggleEnabled: (enabled: boolean) => void;
  onSaveSettings: (settings: ProviderSettingsValues) => void;
  /** App content choice for the inline draft no-match preview. */
  appContentSelection?: ContentSelection;
  renderContentNoMatch?: ProviderSettingsFormProps['renderContentNoMatch'];
  onRemove: () => void;
  isUpdating?: boolean;
  isSavingSettings?: boolean;
  settingsSaved?: boolean;
  settingsError?: string | null;
  activity?: ProviderActivityState | undefined;
  health?: ProviderHealthState | undefined;
  update?: ProviderUpdateState | undefined;
  /** Library titles reading from this provider, shown when it is failing. */
  affectedTitles?: ProviderAffectedTitlesState | undefined;
  /** The classified cause when the provider is currently marked unreachable. */
  unreachableCause?: NetworkCause | undefined;
  embedded?: boolean;
  onRetryLoad?: () => void;
  /** S15 cutover actions for an unverified, held or revoked provider. */
  trustActions?: ProviderTrustActions;
  /** Caller-supplied copy; each key falls back to the English default. */
  labels?: Partial<ProviderDetailPageLabels> | undefined;
}

type ProviderHealthKey = ProviderDetailData['provider']['health'];
type ContentFlagKey = 'nsfw' | 'suggestive' | 'violence';

const DEFAULT_ACTIVITY_LEVEL_NAME: Readonly<Record<ActivityLevelFilter, string>> = {
  all: 'activity',
  info: 'info',
  warn: 'warnings',
  error: 'errors',
};

const DEFAULT_PROVIDER_HEALTH_LABELS: Readonly<Record<ProviderHealthKey, string>> = {
  ok: 'Healthy',
  degraded: 'Degraded',
  broken: 'Broken',
  unknown: 'Unknown',
};

const DEFAULT_CONTENT_FLAG_NAMES: Readonly<Record<ContentFlagKey, string>> = {
  nsfw: 'NSFW',
  suggestive: 'Suggestive',
  violence: 'Violence',
};

/** Package English defaults for capability enum keys; unknown keys stay verbatim. */
const DEFAULT_CAPABILITY_LABELS: Readonly<Record<ProviderCapabilityKey, string>> = {
  'discovery.search': 'Search',
  'discovery.advancedSearch': 'Advanced search',
  'discovery.latest': 'Latest updates',
  'discovery.popular': 'Popular titles',
  'discovery.browse': 'Browse catalogs',
  'metadata.details': 'Series details',
  'metadata.chapters': 'Chapter lists',
  'metadata.pages': 'Page images',
  'metadata.recommendations': 'Recommendations',
  'metadata.relatedTitles': 'Related titles',
  'metadata.tags': 'Tags',
  'metadata.languages': 'Languages',
  'auth.login': 'Login',
  'auth.logout': 'Logout',
  'auth.library': 'Remote library',
  'content.nsfw': 'Mature content',
  'content.ratingFilter': 'Content rating filters',
  'content.tagFilter': 'Tag filters',
  'download.chapters': 'Chapter downloads',
  'download.pages': 'Page downloads',
  'tracking.sync': 'Progress sync',
  'tracking.link': 'External tracking links',
  'ops.officialApi': 'Official API',
  'ops.scraping': 'Web scraping',
  'ops.antiBot': 'Anti-bot measures',
};

const DEFAULT_PERMISSION_LABELS: Readonly<
  Record<ProviderPermission, { readonly label: string; readonly description: string }>
> = {
  'network.http': {
    label: 'HTTP network',
    description: 'Access remote servers over HTTP or HTTPS.',
  },
  'network.websocket': {
    label: 'WebSocket network',
    description: 'Use WebSocket connections.',
  },
  'storage.local': {
    label: 'Local storage',
    description: 'Persist small amounts of data locally.',
  },
  'storage.read': {
    label: 'Read storage',
    description: 'Read stored provider data.',
  },
  'storage.write': {
    label: 'Write storage',
    description: 'Write stored provider data.',
  },
};

function defaultCapabilityLabel(key: string): string {
  return DEFAULT_CAPABILITY_LABELS[key as ProviderCapabilityKey] ?? key;
}

function defaultPermissionLabel(key: string): string {
  return DEFAULT_PERMISSION_LABELS[key as ProviderPermission]?.label ?? key;
}

function defaultPermissionDescription(key: string): string {
  return DEFAULT_PERMISSION_LABELS[key as ProviderPermission]?.description ?? '';
}

function defaultCheckStatus(status: ProviderHealthCheckStatus): string {
  return status;
}

function defaultReportStatus(status: ProviderHealthStatus): string {
  return status;
}

function defaultLogLevel(level: ExtensionLogLevel): string {
  return level;
}

function defaultUpdateCheckMessage(
  status: ProviderUpdateStatus,
  _remoteVersion: string | undefined,
  fallback: string | undefined,
): string {
  return fallback ?? `Update check: ${status}.`;
}

export interface ProviderDetailPageLabels {
  readonly trustBadge: ProviderTrustBadgeLabels;
  readonly trustNotice: ProviderTrustNoticeLabels;
  readonly settingsForm: ProviderSettingsFormLabels;
  readonly providerHealth: Readonly<Record<ProviderHealthKey, string>>;
  /** Display text keyed by the health report's overall status code. */
  readonly reportStatus: (status: ProviderHealthStatus) => string;
  /** Display text keyed by a health-check item's status code. */
  readonly checkStatus: (status: ProviderHealthCheckStatus) => string;
  /** Display label for a health-check item, keyed by its stable check id. */
  readonly healthCheckLabel: (checkId: string, fallback: string) => string;
  /** Display reason for a health-check item, keyed by its stable reason code. */
  readonly healthCheckReason: (
    code: ProviderHealthCheckReasonCode | undefined,
    params: ProviderHealthCheckReasonParams | undefined,
    fallback: string | undefined,
  ) => string;
  /** Display text keyed by an activity log entry's level code. */
  readonly logLevel: (level: ExtensionLogLevel) => string;
  /** Display message for one activity entry, keyed by its stable log code. */
  readonly activityMessage: (entry: {
    readonly code: string;
    readonly message: string;
    readonly details: Record<string, unknown> | null;
  }) => string;
  readonly providerDetails: string;
  readonly backToExtensions: string;
  readonly unreachableBadge: string;
  /** Screen-reader badge label for a provider and its classified unreachable cause. */
  readonly unreachableAria: (providerName: string, cause: NetworkCause) => string;
  readonly uninstallTitle: (providerName: string) => string;
  readonly uninstallBody: string;
  /** Honest removal copy for a bundled first-party provider that startup re-seeds. */
  readonly uninstallBuiltInBody: string;
  readonly cancel: string;
  readonly uninstalling: string;
  readonly uninstallProvider: string;
  readonly uninstall: string;
  readonly healthCheckTitle: string;
  readonly healthCheckDescription: string;
  readonly checking: string;
  readonly retryHealthCheck: string;
  readonly runHealthCheck: string;
  readonly includeNetworkCheck: string;
  readonly noHealthCheckYet: string;
  /** The already-formatted local date/time of the last check. */
  readonly lastCheck: (formattedDate: string) => string;
  readonly healthCheckFailedTitle: string;
  readonly healthCheckResults: string;
  readonly overall: string;
  readonly updatesTitle: string;
  readonly updatesDescription: string;
  readonly retryUpdateCheck: string;
  readonly checkForUpdates: string;
  readonly updateToVersion: (version: string | undefined) => string;
  readonly noManifestUrl: string;
  readonly updateCheckFailedTitle: string;
  /** Keyed by the update check status code, remote version and core fallback message. */
  readonly updateCheckMessage: (
    status: ProviderUpdateStatus,
    remoteVersion: string | undefined,
    fallback: string | undefined,
  ) => string;
  readonly noUpdateCheckYet: string;
  readonly updateConfirmTitle: (providerName: string, version: string | undefined) => string;
  readonly updateConfirmBody: string;
  readonly updating: string;
  readonly updateProvider: string;
  readonly filterByLevel: string;
  readonly filterAllLevels: string;
  readonly filterInfo: string;
  readonly filterWarnings: string;
  readonly filterErrors: string;
  readonly activityEmpty: (level: ActivityLevelFilter) => string;
  readonly activityTitle: string;
  readonly activityDescription: string;
  readonly exportActivity: string;
  readonly clearing: string;
  readonly clearActivity: string;
  readonly activityLoadFailedTitle: string;
  readonly activityEntries: string;
  readonly webAccess: string;
  readonly desktopAppOnly: string;
  readonly checksumIntegrityOnly: string;
  readonly recipe: string;
  readonly enabled: string;
  readonly disabled: string;
  readonly disableProvider: string;
  readonly enableProvider: string;
  readonly viewSource: string;
  readonly providerWarningsTitle: string;
  /** Display message for one stored install warning, keyed by its code. */
  readonly warningText: (warning: ExtensionInstallWarning) => string;
  readonly overviewTitle: string;
  readonly overviewDescription: string;
  readonly publisher: string;
  readonly unknown: string;
  readonly platforms: string;
  readonly languages: string;
  readonly installed: string;
  readonly loadErrorTitle: string;
  readonly loadErrorMessage: string;
  readonly retry: string;
  readonly providerNotFoundTitle: string;
  readonly providerNotFoundDescription: string;
  readonly close: string;
  readonly capabilitiesTitle: string;
  readonly capabilitiesDescription: string;
  readonly noEnabledCapabilities: string;
  readonly disabledCapabilities: (labels: readonly string[]) => string;
  /** Display label for a capability row, keyed by its stored capability id. */
  readonly capabilityLabel: (key: string) => string;
  readonly permissionsTitle: string;
  readonly permissionsDescription: string;
  /** Display label/description for a permission row, keyed by its stored id. */
  readonly permissionLabel: (key: string) => string;
  readonly permissionDescription: (key: string) => string;
  readonly contentFlagsTitle: string;
  readonly contentFlagsDescription: string;
  readonly contentFlagNames: Readonly<Record<ContentFlagKey, string>>;
  readonly contentFlagAria: (flag: ContentFlagKey) => string;
  readonly affectedTitlesTitle: string;
  readonly affectedTitlesDescription: string;
  readonly affectedTitlesCount: (count: number) => string;
  readonly affectedTitlesEmpty: string;
  readonly affectedTitlesLoadErrorTitle: string;
  readonly affectedTitlesListAria: string;
  readonly affectedTitlesChooseSource: string;
  readonly affectedTitlesChooseSourceAria: (title: string) => string;
  readonly affectedTitlesNoAlternate: string;
  readonly affectedTitlesManageProviders: string;
  readonly affectedTitlesFailed: string;
  readonly affectedTitlesSkipped: string;
  readonly affectedTitlesShowAll: (count: number) => string;
  readonly affectedTitlesShowFewer: string;
}

export const DEFAULT_PROVIDER_DETAIL_PAGE_LABELS: ProviderDetailPageLabels = {
  trustBadge: DEFAULT_PROVIDER_TRUST_BADGE_LABELS,
  trustNotice: DEFAULT_PROVIDER_TRUST_NOTICE_LABELS,
  settingsForm: DEFAULT_PROVIDER_SETTINGS_FORM_LABELS,
  providerHealth: DEFAULT_PROVIDER_HEALTH_LABELS,
  reportStatus: defaultReportStatus,
  checkStatus: defaultCheckStatus,
  healthCheckLabel: (_checkId, fallback) => fallback,
  healthCheckReason: (_code, _params, fallback) => fallback ?? '',
  logLevel: defaultLogLevel,
  activityMessage: (entry) => entry.message,
  providerDetails: 'Provider details',
  backToExtensions: 'Back to extensions',
  unreachableBadge: 'Unreachable',
  unreachableAria: (providerName, cause) =>
    `${providerName} unreachable: ${networkCausePhrase(cause)}`,
  uninstallTitle: (providerName) => `Uninstall ${providerName}?`,
  uninstallBody:
    'This removes the provider record and its saved settings from this device. Your library, manga entries, and reading progress stay. You can install the provider again from its manifest URL.',
  uninstallBuiltInBody:
    'This removes the provider record and its saved settings from this device. Your library, manga entries, and reading progress stay. Because this provider is built in, it will not be installed again after a restart or app update, and a backup restore does not bring it back. Only clearing the app’s local data restores it.',
  cancel: 'Cancel',
  uninstalling: 'Uninstalling…',
  uninstallProvider: 'Uninstall provider',
  uninstall: 'Uninstall',
  healthCheckTitle: 'Health check',
  healthCheckDescription:
    "Runs static checks on the install, runtime binding and declared capabilities. The optional network check runs the provider's search once and is off by default.",
  checking: 'Checking…',
  retryHealthCheck: 'Retry health check',
  runHealthCheck: 'Run health check',
  includeNetworkCheck: 'Include network check (runs provider search)',
  noHealthCheckYet: 'No health check has run yet.',
  lastCheck: (formattedDate) => `Last check: ${formattedDate}`,
  healthCheckFailedTitle: 'Health check failed',
  healthCheckResults: 'Health check results',
  overall: 'Overall',
  updatesTitle: 'Updates',
  updatesDescription: 'Checks the recorded manifest URL; nothing is installed until you confirm.',
  retryUpdateCheck: 'Retry update check',
  checkForUpdates: 'Check for updates',
  updateToVersion: (version) => `Update to v${version}`,
  noManifestUrl: 'No manifest URL is recorded for this provider, so updates cannot be checked.',
  updateCheckFailedTitle: 'Update check failed',
  updateCheckMessage: defaultUpdateCheckMessage,
  noUpdateCheckYet: 'No update check has run yet.',
  updateConfirmTitle: (providerName, version) => `Update ${providerName} to v${version}?`,
  updateConfirmBody:
    'The provider manifest is replaced with the validated remote manifest. Enabled state and saved settings stay as they are.',
  updating: 'Updating…',
  updateProvider: 'Update provider',
  filterByLevel: 'Filter activity by level',
  filterAllLevels: 'All levels',
  filterInfo: 'Info',
  filterWarnings: 'Warnings',
  filterErrors: 'Errors',
  activityEmpty: (level) => `No ${DEFAULT_ACTIVITY_LEVEL_NAME[level]} recorded for this provider.`,
  activityTitle: 'Recent activity',
  activityDescription: 'Provider operations, failures and health checks stored on this device.',
  exportActivity: 'Export activity',
  clearing: 'Clearing…',
  clearActivity: 'Clear activity',
  activityLoadFailedTitle: 'Could not load activity',
  activityEntries: 'Provider activity entries',
  webAccess: 'Web access',
  desktopAppOnly: 'Desktop app only',
  checksumIntegrityOnly: 'Checksum (integrity only)',
  recipe: 'Recipe',
  enabled: 'Enabled',
  disabled: 'Disabled',
  disableProvider: 'Disable provider',
  enableProvider: 'Enable provider',
  viewSource: 'View source',
  providerWarningsTitle: 'Provider warnings',
  warningText: (warning) => warning.message,
  overviewTitle: 'Overview',
  overviewDescription: 'Install metadata and supported platforms.',
  publisher: 'Publisher',
  unknown: 'Unknown',
  platforms: 'Platforms',
  languages: 'Languages',
  installed: 'Installed',
  loadErrorTitle: 'Could not load provider',
  loadErrorMessage: 'Provider details failed to load. Try again in a moment.',
  retry: 'Retry',
  providerNotFoundTitle: 'Provider not found',
  providerNotFoundDescription:
    'This provider is not installed on this device. It may have been removed, or the link is wrong.',
  close: 'Close',
  capabilitiesTitle: 'Capabilities',
  capabilitiesDescription: 'Features exposed by this provider.',
  noEnabledCapabilities: 'No enabled capabilities.',
  disabledCapabilities: (labels) => `Disabled: ${labels.join(', ')}`,
  capabilityLabel: defaultCapabilityLabel,
  permissionsTitle: 'Permissions',
  permissionsDescription: 'Network and storage access requested by the provider.',
  permissionLabel: defaultPermissionLabel,
  permissionDescription: defaultPermissionDescription,
  contentFlagsTitle: 'Content flags',
  contentFlagsDescription: 'Mature content support declared in the manifest.',
  contentFlagNames: DEFAULT_CONTENT_FLAG_NAMES,
  contentFlagAria: (flag) => `${DEFAULT_CONTENT_FLAG_NAMES[flag]} content flag`,
  affectedTitlesTitle: 'Affected titles',
  affectedTitlesDescription:
    'Library titles that use this provider. Choose another source to switch one to another provider.',
  affectedTitlesCount: (count) =>
    count === 1
      ? '1 library title uses this provider'
      : `${count} library titles use this provider`,
  affectedTitlesEmpty: 'No library titles use this provider.',
  affectedTitlesLoadErrorTitle: 'Could not load affected titles',
  affectedTitlesListAria: 'Affected library titles',
  affectedTitlesChooseSource: 'Choose another source',
  affectedTitlesChooseSourceAria: (title) => `Choose another source for ${title}`,
  affectedTitlesNoAlternate:
    'No other provider is installed and enabled. Add one in Extensions, then choose another source.',
  affectedTitlesManageProviders: 'Manage providers',
  affectedTitlesFailed: 'Failed',
  affectedTitlesSkipped: 'Skipped',
  affectedTitlesShowAll: (count) => `Show all ${count}`,
  affectedTitlesShowFewer: 'Show fewer',
};

function UninstallProviderDialog({
  open,
  onOpenChange,
  providerName,
  body,
  isUpdating,
  onConfirm,
  labels,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providerName: string;
  body: string;
  isUpdating: boolean;
  onConfirm: () => void;
  labels: ProviderDetailPageLabels;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && isUpdating) return;
        onOpenChange(next);
      }}
    >
      <DialogContent role="alertdialog" size="sm" closeLabel={labels.close}>
        <DialogHeader>
          <DialogTitle>{labels.uninstallTitle(providerName)}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isUpdating}
          >
            {labels.cancel}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={isUpdating}
            onClick={() => {
              onOpenChange(false);
              onConfirm();
            }}
          >
            {isUpdating ? labels.uninstalling : labels.uninstallProvider}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function healthBadgeVariant(
  health: ProviderDetailData['provider']['health'],
): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (health === 'broken') return 'destructive';
  if (health === 'degraded') return 'outline';
  return 'secondary';
}

/**
 * The page frame: a standalone detail route gets the `read` PageContainer, while the
 * master-detail pane is already inside the extensions page frame and adds only its section.
 */
function DetailFrame({
  embedded,
  labels,
  children,
}: {
  embedded: boolean;
  labels: ProviderDetailPageLabels;
  children: ReactNode;
}) {
  const section = (
    <section aria-label={labels.providerDetails} className="@container flex flex-col gap-6">
      {children}
    </section>
  );
  return embedded ? section : <PageContainer variant="read">{section}</PageContainer>;
}

function backAction(
  onBack: (() => void) | undefined,
  labels: ProviderDetailPageLabels,
): {
  action?: { label: string; onClick: () => void };
} {
  return onBack === undefined
    ? {}
    : { action: { label: labels.backToExtensions, onClick: onBack } };
}

function checkBadgeVariant(
  status: ProviderHealthCheckReport['checks'][number]['status'],
): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'fail') return 'destructive';
  if (status === 'degraded') return 'outline';
  if (status === 'skipped') return 'outline';
  return 'secondary';
}

function reportBadgeVariant(
  status: ProviderHealthCheckReport['status'],
): 'secondary' | 'destructive' | 'outline' {
  if (status === 'broken') return 'destructive';
  if (status === 'degraded') return 'outline';
  return 'secondary';
}

function logBadgeVariant(level: ExtensionLogLevel): 'secondary' | 'outline' | 'destructive' {
  if (level === 'error') return 'destructive';
  if (level === 'warn') return 'outline';
  return 'secondary';
}

/** The reachability badge, kept out of the page body so it adds no branch there. */
function UnreachableBadge({
  providerName,
  cause,
  labels,
}: {
  providerName: string;
  cause: NetworkCause | undefined;
  labels: ProviderDetailPageLabels;
}) {
  if (cause === undefined) return null;
  return (
    <output aria-label={labels.unreachableAria(providerName, cause)}>
      <Badge variant="destructive">{labels.unreachableBadge}</Badge>
    </output>
  );
}

function HealthCheckSection({
  health,
  labels,
}: {
  health: ProviderHealthState;
  labels: ProviderDetailPageLabels;
}) {
  return (
    <SettingsSection title={labels.healthCheckTitle} description={labels.healthCheckDescription}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={health.onRun}
            disabled={health.isChecking}
          >
            {health.isChecking
              ? labels.checking
              : health.error !== null
                ? labels.retryHealthCheck
                : labels.runHealthCheck}
          </Button>
          {health.isChecking && health.onCancel !== undefined ? (
            <Button type="button" variant="outline" onClick={health.onCancel}>
              {labels.cancel}
            </Button>
          ) : null}
          {health.canRunNetworkCheck ? (
            <div className="flex items-center gap-2 text-sm">
              <Switch
                checked={health.includeNetwork}
                onCheckedChange={health.onIncludeNetworkChange}
                aria-label={labels.includeNetworkCheck}
              />
              <span>{labels.includeNetworkCheck}</span>
            </div>
          ) : null}
        </div>

        <p className="text-sm text-muted-foreground">
          {health.lastCheckedAt === null
            ? labels.noHealthCheckYet
            : labels.lastCheck(new Date(health.lastCheckedAt).toLocaleString())}
        </p>

        {health.error !== null ? (
          <Alert variant="destructive">
            <AlertTitle>{labels.healthCheckFailedTitle}</AlertTitle>
            <AlertDescription>{health.error}</AlertDescription>
          </Alert>
        ) : null}

        {health.report !== null ? (
          <output aria-label={labels.healthCheckResults} className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">{labels.overall}</span>
              <Badge variant={reportBadgeVariant(health.report.status)}>
                {labels.reportStatus(health.report.status)}
              </Badge>
            </div>
            <DividedList>
              {health.report.checks.map((item) => (
                <DividedRow
                  key={item.id}
                  layout="stacked"
                  className="sm:flex-row sm:items-baseline sm:justify-between"
                >
                  <span className="font-medium">
                    {labels.healthCheckLabel(item.id, item.label)}
                  </span>
                  <span className="flex flex-col gap-1 sm:items-end">
                    <Badge variant={checkBadgeVariant(item.status)}>
                      {labels.checkStatus(item.status)}
                    </Badge>
                    {item.reason !== undefined ? (
                      <span className="text-sm text-muted-foreground">
                        {labels.healthCheckReason(item.reasonCode, item.reasonParams, item.reason)}
                      </span>
                    ) : null}
                  </span>
                </DividedRow>
              ))}
            </DividedList>
          </output>
        ) : null}
      </div>
    </SettingsSection>
  );
}

function UpdateSection({
  data,
  update,
  confirmOpen,
  onConfirmOpenChange,
  providerName,
  labels,
}: {
  data: ProviderDetailData;
  update: ProviderUpdateState;
  confirmOpen: boolean;
  onConfirmOpenChange: (open: boolean) => void;
  providerName: string;
  labels: ProviderDetailPageLabels;
}) {
  const hasManifestUrl = data.provider.manifestUrl !== undefined;
  const available = update.check?.remoteManifest;
  return (
    <SettingsSection title={labels.updatesTitle} description={labels.updatesDescription}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={update.onCheck}
            disabled={update.isChecking || !hasManifestUrl}
          >
            {update.isChecking
              ? labels.checking
              : update.error !== null
                ? labels.retryUpdateCheck
                : labels.checkForUpdates}
          </Button>
          {update.check?.status === 'available' ? (
            <Button type="button" onClick={() => onConfirmOpenChange(true)}>
              {labels.updateToVersion(update.check.remoteVersion)}
            </Button>
          ) : null}
        </div>
        {!hasManifestUrl ? (
          <p className="text-sm text-muted-foreground">{labels.noManifestUrl}</p>
        ) : null}
        {update.error !== null ? (
          <Alert variant="destructive">
            <AlertTitle>{labels.updateCheckFailedTitle}</AlertTitle>
            <AlertDescription>{update.error}</AlertDescription>
          </Alert>
        ) : null}
        {update.check !== null ? (
          <output className="block text-sm text-muted-foreground">
            {labels.updateCheckMessage(
              update.check.status,
              update.check.remoteVersion,
              update.check.message,
            )}
          </output>
        ) : (
          <p className="text-sm text-muted-foreground">{labels.noUpdateCheckYet}</p>
        )}
      </div>

      <Dialog open={confirmOpen} onOpenChange={onConfirmOpenChange}>
        <DialogContent size="sm" closeLabel={labels.close}>
          <DialogHeader>
            <DialogTitle>{labels.updateConfirmTitle(providerName, available?.version)}</DialogTitle>
            <DialogDescription>{labels.updateConfirmBody}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onConfirmOpenChange(false)}
              disabled={update.isApplying}
            >
              {labels.cancel}
            </Button>
            <Button
              type="button"
              onClick={() => {
                onConfirmOpenChange(false);
                update.onApply();
              }}
              disabled={update.isApplying}
            >
              {update.isApplying ? labels.updating : labels.updateProvider}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}

function levelCount(counts: ExtensionLogCounts, level: ActivityLevelFilter): number {
  if (level === 'all') return counts.total;
  if (level === 'error') return counts.errors;
  if (level === 'warn') return counts.warnings;
  return counts.info;
}

function ActivityEmptyMessage({
  level,
  retained,
  labels,
}: {
  level: ActivityLevelFilter;
  retained: number;
  labels: ProviderDetailPageLabels;
}) {
  if (retained > 0) return null;
  return <p className="text-sm text-muted-foreground">{labels.activityEmpty(level)}</p>;
}

function ActivitySection({
  providerId,
  activity,
  labels,
}: {
  providerId: string;
  activity: ProviderActivityState;
  labels: ProviderDetailPageLabels;
}) {
  const logs = activity.logs ?? [];
  const retainedForLevel = levelCount(activity.counts, activity.level);

  return (
    <SettingsSection title={labels.activityTitle} description={labels.activityDescription}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            labels={labels.settingsForm.selectAnnouncements}
            value={activity.level}
            onValueChange={(value) => {
              if (value === 'all' || value === 'info' || value === 'warn' || value === 'error') {
                activity.onLevelChange(value);
              }
            }}
          >
            <SelectTrigger aria-label={labels.filterByLevel} className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{labels.filterAllLevels}</SelectItem>
              <SelectItem value="info">{labels.filterInfo}</SelectItem>
              <SelectItem value="warn">{labels.filterWarnings}</SelectItem>
              <SelectItem value="error">{labels.filterErrors}</SelectItem>
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              downloadJson(
                `${providerId}-activity.json`,
                JSON.stringify(
                  { providerId, exportedAt: new Date().toISOString(), level: activity.level, logs },
                  null,
                  2,
                ),
              );
            }}
            disabled={logs.length === 0}
          >
            {labels.exportActivity}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={activity.onClear}
            disabled={activity.isClearing || activity.counts.total === 0}
          >
            {activity.isClearing ? labels.clearing : labels.clearActivity}
          </Button>
        </div>

        {activity.isLoading ? (
          <LoadingState type="list" count={3} />
        ) : activity.error !== null ? (
          <Alert variant="destructive">
            <AlertTitle>{labels.activityLoadFailedTitle}</AlertTitle>
            <AlertDescription>{activity.error}</AlertDescription>
          </Alert>
        ) : logs.length === 0 ? (
          <ActivityEmptyMessage
            level={activity.level}
            retained={retainedForLevel}
            labels={labels}
          />
        ) : (
          <DividedList aria-label={labels.activityEntries}>
            {logs.map((entry) => (
              <DividedRow key={entry.id} layout="stacked">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={logBadgeVariant(entry.level)}>
                    {labels.logLevel(entry.level)}
                  </Badge>
                  <code className="text-xs text-muted-foreground">{entry.code}</code>
                  {/* react-doctor-disable-next-line react-doctor/no-locale-format-in-render -- ruling: extensions-activity-local-time: the section only renders from a client-side local DB query, so the reader's locale cannot mismatch SSR markup. */}
                  <span className="text-xs text-muted-foreground">
                    {new Date(entry.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="break-words text-sm">{labels.activityMessage(entry)}</p>
              </DividedRow>
            ))}
          </DividedList>
        )}
      </div>
    </SettingsSection>
  );
}

function ProviderOperationsSections({
  providerId,
  data,
  activity,
  health,
  update,
  updateConfirmOpen,
  onUpdateConfirmOpenChange,
  labels,
}: {
  providerId: string;
  data: ProviderDetailData;
  activity?: ProviderActivityState | undefined;
  health?: ProviderHealthState | undefined;
  update?: ProviderUpdateState | undefined;
  updateConfirmOpen: boolean;
  onUpdateConfirmOpenChange: (open: boolean) => void;
  labels: ProviderDetailPageLabels;
}) {
  return (
    <>
      {health !== undefined ? <HealthCheckSection health={health} labels={labels} /> : null}
      {update !== undefined ? (
        <UpdateSection
          data={data}
          update={update}
          confirmOpen={updateConfirmOpen}
          onConfirmOpenChange={onUpdateConfirmOpenChange}
          providerName={data.provider.manifest.name}
          labels={labels}
        />
      ) : null}
      {activity !== undefined ? (
        <ActivitySection providerId={providerId} activity={activity} labels={labels} />
      ) : null}
    </>
  );
}

const AFFECTED_TITLES_PREVIEW_LIMIT = 5;

function providerIsFailing(input: {
  readonly health: ProviderDetailData['provider']['health'];
  readonly report: ProviderHealthCheckReport | null;
  readonly unreachableCause: NetworkCause | undefined;
  readonly hasRecentFailures: boolean;
}): boolean {
  return (
    input.health === 'degraded' ||
    input.health === 'broken' ||
    input.report?.status === 'degraded' ||
    input.report?.status === 'broken' ||
    input.unreachableCause !== undefined ||
    input.hasRecentFailures
  );
}

function AffectedTitleRow({
  title,
  canChooseAnotherSource,
  hintId,
  onChooseAnotherSource,
  labels,
}: {
  readonly title: ProviderAffectedTitle;
  readonly canChooseAnotherSource: boolean;
  readonly hintId: string;
  readonly onChooseAnotherSource: (title: ProviderAffectedTitle) => void;
  readonly labels: ProviderDetailPageLabels;
}) {
  const chooseLabel = labels.affectedTitlesChooseSourceAria(title.title);
  const statusLine =
    title.status === undefined
      ? undefined
      : `${title.status === 'failed' ? labels.affectedTitlesFailed : labels.affectedTitlesSkipped}${title.reason === undefined ? '' : `: ${title.reason}`}`;
  return (
    <DividedRow layout="stacked" className="sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="font-medium break-words">{title.title}</p>
        {statusLine === undefined ? null : (
          <p className="text-xs break-words text-muted-foreground">{statusLine}</p>
        )}
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!canChooseAnotherSource}
        aria-label={chooseLabel}
        {...(canChooseAnotherSource ? {} : { 'aria-describedby': hintId })}
        onClick={() => onChooseAnotherSource(title)}
      >
        {labels.affectedTitlesChooseSource}
      </Button>
    </DividedRow>
  );
}

function AffectedTitlesHint({
  id,
  onManageProviders,
  labels,
}: {
  readonly id: string;
  readonly onManageProviders: (() => void) | undefined;
  readonly labels: ProviderDetailPageLabels;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p id={id} className="text-sm text-muted-foreground">
        {labels.affectedTitlesNoAlternate}
      </p>
      {onManageProviders === undefined ? null : (
        <Button type="button" size="sm" variant="outline" onClick={onManageProviders}>
          {labels.affectedTitlesManageProviders}
        </Button>
      )}
    </div>
  );
}

function AffectedTitlesList({
  affectedTitles,
  expanded,
  onToggleExpanded,
  hintId,
  labels,
}: {
  readonly affectedTitles: ProviderAffectedTitlesState;
  readonly expanded: boolean;
  readonly onToggleExpanded: () => void;
  readonly hintId: string;
  readonly labels: ProviderDetailPageLabels;
}) {
  const titles = affectedTitles.titles;
  const hasMore = titles.length > AFFECTED_TITLES_PREVIEW_LIMIT;
  const visible = expanded || !hasMore ? titles : titles.slice(0, AFFECTED_TITLES_PREVIEW_LIMIT);
  return (
    <>
      <output className="block text-sm text-muted-foreground">
        {labels.affectedTitlesCount(titles.length)}
      </output>
      <DividedList aria-label={labels.affectedTitlesListAria}>
        {visible.map((title) => (
          <AffectedTitleRow
            key={title.entryId}
            title={title}
            canChooseAnotherSource={affectedTitles.canChooseAnotherSource}
            hintId={hintId}
            onChooseAnotherSource={affectedTitles.onChooseAnotherSource}
            labels={labels}
          />
        ))}
      </DividedList>
      {hasMore ? (
        <div className="flex">
          <Button type="button" size="sm" variant="ghost" onClick={onToggleExpanded}>
            {expanded
              ? labels.affectedTitlesShowFewer
              : labels.affectedTitlesShowAll(titles.length)}
          </Button>
        </div>
      ) : null}
      {affectedTitles.canChooseAnotherSource ? null : (
        <AffectedTitlesHint
          id={hintId}
          onManageProviders={affectedTitles.onManageProviders}
          labels={labels}
        />
      )}
    </>
  );
}

function AffectedTitlesContent({
  affectedTitles,
  expanded,
  onToggleExpanded,
  hintId,
  labels,
}: {
  readonly affectedTitles: ProviderAffectedTitlesState;
  readonly expanded: boolean;
  readonly onToggleExpanded: () => void;
  readonly hintId: string;
  readonly labels: ProviderDetailPageLabels;
}) {
  if (affectedTitles.isLoading) return <LoadingState type="list" count={3} />;
  if (affectedTitles.error !== null) {
    return (
      <>
        <Alert variant="destructive">
          <AlertTitle>{labels.affectedTitlesLoadErrorTitle}</AlertTitle>
          <AlertDescription>{affectedTitles.error}</AlertDescription>
        </Alert>
        {affectedTitles.onRetry === undefined ? null : (
          <div className="flex">
            <Button type="button" size="sm" variant="outline" onClick={affectedTitles.onRetry}>
              {labels.retry}
            </Button>
          </div>
        )}
      </>
    );
  }
  if (affectedTitles.titles.length === 0) {
    return <p className="text-sm text-muted-foreground">{labels.affectedTitlesEmpty}</p>;
  }
  return (
    <AffectedTitlesList
      affectedTitles={affectedTitles}
      expanded={expanded}
      onToggleExpanded={onToggleExpanded}
      hintId={hintId}
      labels={labels}
    />
  );
}

/**
 * "Affected titles" (B6): shown only while the provider is failing, so a
 * healthy source keeps its detail page calm and the section always answers
 * "what breaks if this source stays down, and where can each title move?".
 */
function ProviderAffectedTitlesSection({
  providerHealth,
  healthReport,
  unreachableCause,
  affectedTitles,
  labels,
}: {
  readonly providerHealth: ProviderDetailData['provider']['health'];
  readonly healthReport: ProviderHealthCheckReport | null;
  readonly unreachableCause: NetworkCause | undefined;
  readonly affectedTitles: ProviderAffectedTitlesState;
  readonly labels: ProviderDetailPageLabels;
}) {
  const [expanded, setExpanded] = useStateReducer(
    (_expanded: boolean, next: boolean) => next,
    false,
  );
  const hintId = useId();
  if (
    !providerIsFailing({
      health: providerHealth,
      report: healthReport,
      unreachableCause,
      hasRecentFailures: affectedTitles.hasRecentFailures,
    })
  ) {
    return null;
  }
  return (
    <SettingsSection
      title={labels.affectedTitlesTitle}
      description={labels.affectedTitlesDescription}
    >
      <div className="flex flex-col gap-4">
        <AffectedTitlesContent
          affectedTitles={affectedTitles}
          expanded={expanded}
          onToggleExpanded={() => setExpanded(!expanded)}
          hintId={hintId}
          labels={labels}
        />
      </div>
    </SettingsSection>
  );
}

/** The back link is static; the name, badges and actions wait for the provider's record. */
function ProviderDetailLoading({
  onBack,
  labels,
}: {
  readonly onBack: (() => void) | undefined;
  labels: ProviderDetailPageLabels;
}) {
  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-2">
          {onBack !== undefined ? (
            <Button type="button" variant="ghost" className="w-fit px-0" onClick={onBack}>
              {labels.backToExtensions}
            </Button>
          ) : null}
          <div>
            <div className="flex h-8 items-center">
              <Skeleton className="h-6 w-48" />
            </div>
            <div className="flex h-5 items-center">
              <Skeleton className="h-3 w-40" />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Skeleton className="h-6 w-16" />
            <Skeleton className="h-6 w-16" />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Skeleton className="h-10 w-36" />
          <Skeleton className="h-10 w-24" />
          <Skeleton className="h-10 w-28" />
        </div>
      </div>
      <LoadingState type="sections" count={3} />
    </>
  );
}

/** A recipe-backed provider is marked once in the header. */
function RecipeBadge({
  provider,
  labels,
}: {
  provider: ProviderDetailData['provider'];
  labels: ProviderDetailPageLabels;
}) {
  if (provider.manifest.recipe === undefined) return null;
  return <Badge variant="outline">{labels.recipe}</Badge>;
}

/** Recipe-only overview rows; a code provider renders nothing extra. */
function ProviderOverviewRecipeRows({
  provider,
  labels,
}: {
  provider: ProviderDetailData['provider'];
  labels: ProviderDetailPageLabels;
}) {
  if (provider.manifest.recipe === undefined && provider.checksum === undefined) return null;
  return (
    <>
      {provider.manifest.recipe !== undefined ? (
        <div>
          {/* Recipes are a desktop feature; a stored approval flag never runs one on the web. */}
          <dt className="text-sm text-muted-foreground">{labels.webAccess}</dt>
          <dd>{labels.desktopAppOnly}</dd>
        </div>
      ) : null}
      {provider.checksum !== undefined ? (
        <div className="sm:col-span-2">
          <dt className="text-sm text-muted-foreground">{labels.checksumIntegrityOnly}</dt>
          <dd>
            <code className="break-all text-xs">{provider.checksum}</code>
          </dd>
        </div>
      ) : null}
    </>
  );
}

function ProviderDetailHeader({
  provider,
  trust,
  unreachableCause,
  onBack,
  isUpdating,
  onToggleEnabled,
  onUninstall,
  labels,
}: {
  provider: ProviderDetailData['provider'];
  trust: ProviderDetailData['trust'];
  unreachableCause: NetworkCause | undefined;
  onBack: (() => void) | undefined;
  isUpdating: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  onUninstall: () => void;
  labels: ProviderDetailPageLabels;
}) {
  return (
    <PageHeader
      title={provider.manifest.name}
      description={`v${provider.installedVersion} · ${provider.manifest.id}`}
      {...(onBack === undefined
        ? {}
        : { back: { label: labels.backToExtensions, onClick: onBack } })}
      meta={
        <>
          <Badge variant={provider.enabled ? 'default' : 'outline'}>
            {provider.enabled ? labels.enabled : labels.disabled}
          </Badge>
          <Badge variant={healthBadgeVariant(provider.health)}>
            {labels.providerHealth[provider.health]}
          </Badge>
          <RecipeBadge provider={provider} labels={labels} />
          <ProviderTrustBadge trust={trust} labels={labels.trustBadge} />
          <UnreachableBadge
            providerName={provider.manifest.name}
            cause={unreachableCause}
            labels={labels}
          />
        </>
      }
      actions={
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={isUpdating || provider.health === 'broken'}
            onClick={() => onToggleEnabled(!provider.enabled)}
          >
            {provider.enabled ? labels.disableProvider : labels.enableProvider}
          </Button>
          <Button type="button" variant="destructive" disabled={isUpdating} onClick={onUninstall}>
            {labels.uninstall}
          </Button>
          <a
            href={provider.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className={cn(buttonVariants.outline, buttonSizes.default, '[&_svg]:size-4')}
          >
            {labels.viewSource}
            <ExternalLink aria-hidden />
          </a>
        </>
      }
    />
  );
}

function ProviderWarningsAlert({
  provider,
  labels,
}: {
  provider: ProviderDetailData['provider'];
  labels: ProviderDetailPageLabels;
}) {
  if (provider.warnings.length === 0) return null;
  return (
    <Alert variant="destructive">
      <AlertTitle>{labels.providerWarningsTitle}</AlertTitle>
      <AlertDescription>
        <ul className="list-disc pl-5">
          {provider.warnings.map((warning) => (
            <li key={warning.code}>{labels.warningText(warning)}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

function ProviderOverviewSection({
  provider,
  labels,
}: {
  provider: ProviderDetailData['provider'];
  labels: ProviderDetailPageLabels;
}) {
  return (
    <SettingsSection title={labels.overviewTitle} description={labels.overviewDescription}>
      <dl className="grid gap-4 @xl:grid-cols-2">
        <div>
          <dt className="text-sm text-muted-foreground">{labels.publisher}</dt>
          <dd>{provider.manifest.source.publisher ?? labels.unknown}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">{labels.platforms}</dt>
          <dd>{provider.manifest.compatibility.platforms.join(', ')}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">{labels.languages}</dt>
          <dd>{provider.manifest.languages.join(', ') || '—'}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">{labels.installed}</dt>
          {/* react-doctor-disable-next-line react-doctor/no-locale-format-in-render -- ruling: extensions-installed-at-local-time: this row only renders after the client-side local DB query resolves (the server has no DB), so formatting the install timestamp in the reader's locale cannot mismatch SSR markup. */}
          <dd>{new Date(provider.installedAt).toLocaleString()}</dd>
        </div>
        <ProviderOverviewRecipeRows provider={provider} labels={labels} />
      </dl>
    </SettingsSection>
  );
}

export function ProviderDetailPage({
  providerId,
  data,
  isLoading,
  isError,
  onBack,
  onToggleEnabled,
  onSaveSettings,
  appContentSelection,
  renderContentNoMatch,
  onRemove,
  isUpdating = false,
  isSavingSettings = false,
  settingsSaved = false,
  settingsError = null,
  activity,
  health,
  update,
  affectedTitles,
  unreachableCause,
  embedded = false,
  onRetryLoad,
  trustActions,
  labels,
}: ProviderDetailPageProps) {
  const copy = withLabelDefaults(DEFAULT_PROVIDER_DETAIL_PAGE_LABELS, labels);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [updateConfirmOpen, setUpdateConfirmOpen] = useState(false);

  if (isLoading) {
    return (
      <DetailFrame embedded={embedded} labels={copy}>
        <ProviderDetailLoading onBack={onBack} labels={copy} />
      </DetailFrame>
    );
  }

  if (isError) {
    return (
      <DetailFrame embedded={embedded} labels={copy}>
        <ErrorState
          title={copy.loadErrorTitle}
          message={copy.loadErrorMessage}
          labels={{ retry: copy.retry }}
          {...(onRetryLoad === undefined ? {} : { onRetry: onRetryLoad })}
        />
      </DetailFrame>
    );
  }

  if (data === null || data === undefined) {
    return (
      <DetailFrame embedded={embedded} labels={copy}>
        <EmptyState
          type="provider-not-found"
          title={copy.providerNotFoundTitle}
          description={copy.providerNotFoundDescription}
          {...backAction(onBack, copy)}
        />
      </DetailFrame>
    );
  }

  const { provider, capabilities, permissions } = data;
  const enabledCapabilities = capabilities.filter((row) => row.enabled);
  const disabledCapabilities = capabilities.filter((row) => !row.enabled);

  return (
    <DetailFrame embedded={embedded} labels={copy}>
      <ProviderDetailHeader
        provider={provider}
        trust={data.trust}
        unreachableCause={unreachableCause}
        onBack={onBack}
        isUpdating={isUpdating}
        onToggleEnabled={onToggleEnabled}
        onUninstall={() => setConfirmOpen(true)}
        labels={copy}
      />

      <ProviderTrustNotice
        trust={data.trust}
        providerName={provider.manifest.name}
        {...trustActions}
        labels={copy.trustNotice}
      />

      <ProviderWarningsAlert provider={provider} labels={copy} />

      {affectedTitles === undefined ? null : (
        <ProviderAffectedTitlesSection
          providerHealth={provider.health}
          healthReport={health?.report ?? null}
          unreachableCause={unreachableCause}
          affectedTitles={affectedTitles}
          labels={copy}
        />
      )}

      <ProviderOverviewSection provider={provider} labels={copy} />

      <ProviderOperationsSections
        providerId={providerId}
        data={data}
        activity={activity}
        health={health}
        update={update}
        updateConfirmOpen={updateConfirmOpen}
        onUpdateConfirmOpenChange={setUpdateConfirmOpen}
        labels={copy}
      />

      <ProviderSettingsForm
        key={`${provider.id}:${JSON.stringify(data.settings)}`}
        manifest={provider.manifest}
        settings={data.settings}
        isSaving={isSavingSettings}
        isSaved={settingsSaved}
        errorMessage={settingsError}
        onSave={onSaveSettings}
        {...(appContentSelection === undefined ? {} : { appContentSelection })}
        {...(renderContentNoMatch === undefined ? {} : { renderContentNoMatch })}
        labels={copy.settingsForm}
      />

      <SettingsSection title={copy.capabilitiesTitle} description={copy.capabilitiesDescription}>
        <div className="flex flex-col gap-4">
          {enabledCapabilities.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {enabledCapabilities.map((row) => (
                <li key={row.key}>
                  <Badge>{copy.capabilityLabel(row.key)}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{copy.noEnabledCapabilities}</p>
          )}
          {disabledCapabilities.length > 0 ? (
            <p className="text-sm text-muted-foreground">
              {copy.disabledCapabilities(
                disabledCapabilities.map((row) => copy.capabilityLabel(row.key)),
              )}
            </p>
          ) : null}
        </div>
      </SettingsSection>

      <SettingsSection title={copy.permissionsTitle} description={copy.permissionsDescription}>
        <ul className="flex flex-col gap-3">
          {permissions.map((row) => (
            <ListRow as="li" key={row.key} tone="plain" padding="md">
              <p className="font-medium">{copy.permissionLabel(row.key)}</p>
              <p className="text-sm text-muted-foreground">{copy.permissionDescription(row.key)}</p>
            </ListRow>
          ))}
        </ul>
      </SettingsSection>

      <SettingsSection title={copy.contentFlagsTitle} description={copy.contentFlagsDescription}>
        <DividedList as="dl">
          <DividedRow as="div" data-testid="content-flag-tile">
            <dt>{copy.contentFlagNames.nsfw}</dt>
            <dd>
              <Switch
                checked={provider.manifest.contentFlags.nsfw}
                disabled
                aria-label={copy.contentFlagAria('nsfw')}
              />
            </dd>
          </DividedRow>
          <DividedRow as="div" data-testid="content-flag-tile">
            <dt>{copy.contentFlagNames.suggestive}</dt>
            <dd>
              <Switch
                checked={provider.manifest.contentFlags.suggestive}
                disabled
                aria-label={copy.contentFlagAria('suggestive')}
              />
            </dd>
          </DividedRow>
          <DividedRow as="div" data-testid="content-flag-tile">
            <dt>{copy.contentFlagNames.violence}</dt>
            <dd>
              <Switch
                checked={provider.manifest.contentFlags.violence}
                disabled
                aria-label={copy.contentFlagAria('violence')}
              />
            </dd>
          </DividedRow>
        </DividedList>
      </SettingsSection>

      <UninstallProviderDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        providerName={provider.manifest.name}
        body={
          data.trust?.trustClass === 'official-bundled'
            ? copy.uninstallBuiltInBody
            : copy.uninstallBody
        }
        isUpdating={isUpdating}
        onConfirm={onRemove}
        labels={copy}
      />
    </DetailFrame>
  );
}
