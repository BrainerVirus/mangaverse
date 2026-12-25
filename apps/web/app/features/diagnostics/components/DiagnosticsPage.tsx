import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  DividedList,
  DividedRow,
  LoadingState,
  SettingsSection,
  PageColumn,
  PageColumns,
  PageHeader,
} from '@app/design-system';
import { ErrorState } from '@/components/LocalizedStates';
import type { PlatformCapabilities } from '@app/platform';
import { useLingui } from '@lingui/react/macro';
import { useMemo, useState, type ReactNode } from 'react';
import { LocaleScope } from '@/i18n/LocaleScope';

import { formatDiagnosticsReport, formatStorageBytes } from '../format-diagnostics-report.js';
import type { DiagnosticsReport } from '../types.js';

export interface DiagnosticsPageProps {
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly isRefreshing?: boolean;
  readonly report: DiagnosticsReport | null;
  readonly capabilities: PlatformCapabilities;
  onRefresh: () => void;
  onCopyReport: (text: string) => void | Promise<void>;
  /** What comes last on the page, whether or not the report has loaded: the event log. */
  readonly children?: ReactNode;
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 py-1 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-mono text-foreground">{value}</dd>
    </div>
  );
}

function YesNo({ value }: { value: boolean }) {
  const { t } = useLingui();
  return value
    ? t({ id: 'diagnostics.yes', message: 'yes' })
    : t({ id: 'diagnostics.no', message: 'no' });
}

function useYesNo(): (value: boolean) => string {
  const { t } = useLingui();
  return (value) =>
    value
      ? t({ id: 'diagnostics.yes', message: 'yes' })
      : t({ id: 'diagnostics.no', message: 'no' });
}

function CapabilityGrid({ capabilities }: { capabilities: PlatformCapabilities }) {
  const { t } = useLingui();
  const entries = useMemo(() => {
    const { runtime: _runtime, ...flags } = capabilities;
    return Object.entries(flags).sort(([left], [right]) => left.localeCompare(right));
  }, [capabilities]);

  return (
    <DividedList
      as="dl"
      aria-label={t({ id: 'diagnostics.capabilities.aria', message: 'Platform capabilities' })}
    >
      {entries.map(([key, enabled]) => (
        <DividedRow as="div" key={key}>
          <dt className="text-muted-foreground">{key}</dt>
          <dd>
            <Badge variant={enabled ? 'secondary' : 'outline'}>
              <YesNo value={enabled} />
            </Badge>
          </dd>
        </DividedRow>
      ))}
    </DividedList>
  );
}

function PlatformSection({ report }: { report: DiagnosticsReport }) {
  const { t } = useLingui();
  return (
    <SettingsSection
      title={t({ id: 'diagnostics.platform.title', message: 'Platform' })}
      description={t({
        id: 'diagnostics.platform.description',
        message: 'Environment snapshot from the active platform adapter.',
      })}
    >
      <dl className="divide-y divide-border">
        {report.platformSnapshot.platform !== undefined ? (
          <InfoRow
            label={t({ id: 'diagnostics.platform.title', message: 'Platform' })}
            value={String(report.platformSnapshot.platform)}
          />
        ) : null}
        {report.platformSnapshot.arch !== undefined ? (
          <InfoRow
            label={t({ id: 'diagnostics.platform.arch', message: 'Architecture' })}
            value={report.platformSnapshot.arch}
          />
        ) : null}
        {report.platformSnapshot.electronVersion !== undefined ? (
          <InfoRow label="Electron" value={report.platformSnapshot.electronVersion} />
        ) : null}
        {report.platformSnapshot.chromeVersion !== undefined ? (
          <InfoRow label="Chrome" value={report.platformSnapshot.chromeVersion} />
        ) : null}
        {report.platformSnapshot.nodeVersion !== undefined ? (
          <InfoRow label="Node" value={report.platformSnapshot.nodeVersion} />
        ) : null}
        {report.platformSnapshot.userDataConfigured !== undefined ? (
          <InfoRow
            label={t({ id: 'diagnostics.platform.userData', message: 'User data path' })}
            value={
              report.platformSnapshot.userDataConfigured
                ? t({ id: 'diagnostics.platform.configured', message: 'configured' })
                : t({ id: 'diagnostics.platform.notConfigured', message: 'not configured' })
            }
          />
        ) : null}
      </dl>
    </SettingsSection>
  );
}

function StorageSection({ report }: { report: DiagnosticsReport }) {
  const { t } = useLingui();
  const yesNo = useYesNo();
  const bytes = (value: number | undefined) =>
    value === undefined || Number.isNaN(value)
      ? t({ id: 'diagnostics.storage.unknownSize', message: 'unknown' })
      : formatStorageBytes(value);
  return (
    <SettingsSection
      title={t({ id: 'diagnostics.storage.title', message: 'Storage' })}
      description={t({
        id: 'diagnostics.storage.description',
        message: 'Browser or desktop storage estimates when available.',
      })}
    >
      {report.storageEstimate === null ? (
        <p className="text-sm text-muted-foreground">
          {t({
            id: 'diagnostics.storage.unavailable',
            message: 'Storage estimates are not available on this runtime.',
          })}
        </p>
      ) : (
        <dl className="divide-y divide-border">
          <InfoRow
            label={t({ id: 'diagnostics.storage.quota', message: 'Quota' })}
            value={bytes(report.storageEstimate.quota)}
          />
          <InfoRow
            label={t({ id: 'diagnostics.storage.usage', message: 'Usage' })}
            value={bytes(report.storageEstimate.usage)}
          />
          <InfoRow
            label={t({ id: 'diagnostics.storage.persisted', message: 'Persisted' })}
            value={yesNo(report.storageEstimate.persisted === true)}
          />
        </dl>
      )}
    </SettingsSection>
  );
}

function LocalDatabaseSection({ report }: { report: DiagnosticsReport }) {
  const { t } = useLingui();
  const title = t({ id: 'diagnostics.database.title', message: 'Local database' });
  const description = t({
    id: 'diagnostics.database.description',
    message: 'Counts from your on-device SQLite library.',
  });
  if (!report.localDatabaseReady || report.localData === null) {
    return (
      <SettingsSection title={title} description={description}>
        <Alert variant="destructive">
          <AlertTitle>
            {t({ id: 'diagnostics.database.unavailableTitle', message: 'Database unavailable' })}
          </AlertTitle>
          <AlertDescription>
            {t({
              id: 'diagnostics.database.unavailable',
              message: 'Local SQLite is not ready. Library counts cannot be collected.',
            })}
          </AlertDescription>
        </Alert>
      </SettingsSection>
    );
  }

  const localData = report.localData;
  return (
    <SettingsSection title={title} description={description}>
      <dl className="divide-y divide-border">
        <InfoRow
          label={t({ id: 'diagnostics.database.libraryEntries', message: 'Library entries' })}
          value={String(localData.libraryEntryCount)}
        />
        <InfoRow
          label={t({ id: 'diagnostics.database.mangaIdentities', message: 'Manga identities' })}
          value={String(localData.mangaIdentityCount)}
        />
        <InfoRow
          label={t({
            id: 'diagnostics.database.installedExtensions',
            message: 'Installed extensions',
          })}
          value={String(localData.installedExtensionCount)}
        />
        <InfoRow
          label={t({ id: 'diagnostics.database.enabledExtensions', message: 'Enabled extensions' })}
          value={String(localData.enabledExtensionCount)}
        />
        <InfoRow
          label={t({ id: 'diagnostics.database.brokenExtensions', message: 'Broken extensions' })}
          value={String(localData.brokenExtensionCount)}
        />
        <InfoRow
          label={t({ id: 'diagnostics.database.categories', message: 'Categories' })}
          value={String(localData.categoryCount)}
        />
        <InfoRow
          label={t({ id: 'diagnostics.database.providerSettings', message: 'Provider settings' })}
          value={String(localData.providerSettingsCount)}
        />
        <InfoRow
          label={t({ id: 'diagnostics.database.extensionLogs', message: 'Extension log entries' })}
          value={String(localData.extensionLogCount)}
        />
        <InfoRow
          label={t({
            id: 'diagnostics.database.extensionErrors',
            message: 'Extension errors logged',
          })}
          value={String(localData.extensionErrorLogCount)}
        />
      </dl>
    </SettingsSection>
  );
}

function LocalServiceSection({ report }: { report: DiagnosticsReport }) {
  const { t } = useLingui();
  const yesNo = useYesNo();
  if (report.localService === null) return null;
  const notApplicable = t({ id: 'diagnostics.notApplicable', message: 'n/a' });

  return (
    <SettingsSection
      title={t({ id: 'diagnostics.service.title', message: 'Local service' })}
      description={t({
        id: 'diagnostics.service.description',
        message: 'Desktop-only helper service status.',
      })}
    >
      <dl className="divide-y divide-border">
        <InfoRow
          label={t({ id: 'diagnostics.service.running', message: 'Running' })}
          value={yesNo(report.localService.running)}
        />
        <InfoRow
          label={t({ id: 'diagnostics.service.host', message: 'Host' })}
          value={report.localService.host ?? notApplicable}
        />
        <InfoRow
          label={t({ id: 'diagnostics.service.port', message: 'Port' })}
          value={
            report.localService.port !== null ? String(report.localService.port) : notApplicable
          }
        />
      </dl>
    </SettingsSection>
  );
}

export function DiagnosticsPage(props: DiagnosticsPageProps) {
  return (
    <LocaleScope>
      <LocalizedDiagnosticsPage {...props} />
    </LocaleScope>
  );
}

function LocalizedDiagnosticsPage({
  isLoading,
  isError,
  isRefreshing = false,
  report,
  capabilities,
  onRefresh,
  onCopyReport,
  children,
}: DiagnosticsPageProps) {
  const { t } = useLingui();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const pageTitle = t({ id: 'diagnostics.title', message: 'Diagnostics' });
  const pageDescription = t({
    id: 'diagnostics.description',
    message:
      'About MangaVerse, platform details, storage usage, and local database health for troubleshooting.',
  });
  const refreshLabel = t({ id: 'diagnostics.refresh', message: 'Refresh diagnostics' });
  const copyLabel = t({ id: 'diagnostics.copyReport', message: 'Copy report' });

  if (isError) {
    return (
      <section aria-label={pageTitle} className="flex flex-col gap-6">
        <ErrorState
          title={t({ id: 'diagnostics.loadFailedTitle', message: 'Could not load diagnostics' })}
          message={t({
            id: 'diagnostics.loadFailed',
            message:
              'Local database or platform information is unavailable. Try reloading the page.',
          })}
        />
        {children}
      </section>
    );
  }

  // No report and no error means the report is still being fetched. Rendering the error state
  // here painted a short page for the fetch window, so everything below it (the event log)
  // jumped into view and back out when the report arrived.
  if (isLoading || report === null) {
    return (
      <section aria-label={pageTitle} className="flex flex-col gap-6">
        <PageHeader
          title={pageTitle}
          description={pageDescription}
          actions={
            <>
              <Button disabled>{refreshLabel}</Button>
              <Button variant="outline" disabled>
                {copyLabel}
              </Button>
            </>
          }
        />
        <LoadingState type="sections" count={3} />
        {children}
      </section>
    );
  }

  const formattedReport = formatDiagnosticsReport(report);

  return (
    <section aria-label={pageTitle} className="flex flex-col gap-6">
      <PageHeader
        title={pageTitle}
        description={pageDescription}
        actions={
          <>
            <Button onClick={onRefresh} disabled={isRefreshing}>
              {isRefreshing
                ? t({ id: 'diagnostics.refreshing', message: 'Refreshing…' })
                : refreshLabel}
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                void Promise.resolve(onCopyReport(formattedReport))
                  .then(() => setCopyState('copied'))
                  .catch(() => setCopyState('failed'));
              }}
            >
              {copyLabel}
            </Button>
            {copyState === 'copied' ? (
              <output className="text-sm text-muted-foreground">
                {t({ id: 'diagnostics.copied', message: 'Copied to clipboard' })}
              </output>
            ) : null}
            {copyState === 'failed' ? (
              <output className="text-sm text-destructive">
                {t({ id: 'diagnostics.copyFailed', message: 'Could not copy report' })}
              </output>
            ) : null}
          </>
        }
      />

      <PageColumns gap="loose">
        <PageColumn>
          <SettingsSection
            title={t({ id: 'diagnostics.about.title', message: 'About' })}
            description={t({
              id: 'diagnostics.about.description',
              message: 'Application identity and build information.',
            })}
          >
            <dl className="divide-y divide-border">
              <InfoRow
                label={t({ id: 'diagnostics.about.app', message: 'App' })}
                value={report.appName}
              />
              <InfoRow
                label={t({ id: 'diagnostics.about.version', message: 'Version' })}
                value={report.appVersion}
              />
              <InfoRow
                label={t({ id: 'diagnostics.about.runtime', message: 'Runtime' })}
                value={report.runtime}
              />
              <InfoRow
                label={t({ id: 'diagnostics.about.generated', message: 'Generated' })}
                value={report.generatedAt}
              />
            </dl>
          </SettingsSection>

          <PlatformSection report={report} />
        </PageColumn>
        <PageColumn>
          <SettingsSection
            title={t({ id: 'diagnostics.capabilities.title', message: 'Capabilities' })}
            description={t({
              id: 'diagnostics.capabilities.description',
              message: 'Features available on this device and runtime.',
            })}
          >
            <CapabilityGrid capabilities={capabilities} />
          </SettingsSection>

          <StorageSection report={report} />
        </PageColumn>
        <PageColumn>
          <LocalDatabaseSection report={report} />

          <LocalServiceSection report={report} />

          {children}
        </PageColumn>
      </PageColumns>
    </section>
  );
}
