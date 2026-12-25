import { useLingui } from '@lingui/react/macro';
import type { PlatformUpdateState } from '@app/platform';
import {
  Button,
  Card,
  CardContent,
  LoadingState,
  PageColumn,
  PageColumns,
  PageContainer,
  PageHeader,
  SettingsSection,
} from '@app/design-system';

import { LocaleScope } from '@/i18n/LocaleScope';
import {
  describeUpdate,
  formatLastChecked,
  updateAction,
  updateChannel,
} from '../describe-update.js';

export interface UpdatesPageProps {
  /** `null` while main has not answered yet, or in a build with no desktop bridge. */
  readonly state: PlatformUpdateState | null;
  readonly isDesktop: boolean;
  onCheck: () => void;
  onInstall: () => void;
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 py-1 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-mono text-foreground">{value}</dd>
    </div>
  );
}

export function UpdatesPage(props: UpdatesPageProps) {
  return (
    <LocaleScope>
      <LocalizedUpdatesPage {...props} />
    </LocaleScope>
  );
}

function LocalizedUpdatesPage({ state, isDesktop, onCheck, onInstall }: UpdatesPageProps) {
  const { t, i18n } = useLingui();
  const title = t({ id: 'settings.nav.updates', message: 'Updates' });
  const descriptionText = t({
    id: 'updates.description',
    message: 'Keep MangaVerse current. Updates download in the background.',
  });

  if (!isDesktop) {
    return (
      <PageContainer variant="read">
        <section aria-label={title} className="flex flex-col gap-6">
          <PageHeader title={title} description={descriptionText} />
          <Card>
            <CardContent className="p-4">
              <p className="text-sm text-muted-foreground">
                {t({
                  id: 'updates.webNote',
                  message:
                    'Updates are handled by the desktop app. In a browser you always run the current version.',
                })}
              </p>
            </CardContent>
          </Card>
        </section>
      </PageContainer>
    );
  }

  if (state === null) {
    return (
      <PageContainer variant="read" columns={2}>
        <section aria-label={title} className="flex flex-col gap-6">
          <PageHeader title={title} description={descriptionText} />
          <LoadingState type="sections" count={2} />
        </section>
      </PageContainer>
    );
  }

  const description = describeUpdate(state, i18n);
  const action = updateAction(state, i18n);

  return (
    <PageContainer variant="read" columns={2}>
      <section aria-label={title} className="flex flex-col gap-6">
        <PageHeader
          title={title}
          description={descriptionText}
          actions={
            <Button
              disabled={action.kind === 'off'}
              aria-disabled={action.kind === 'busy' ? true : undefined}
              onClick={
                action.kind === 'check'
                  ? onCheck
                  : action.kind === 'install'
                    ? onInstall
                    : undefined
              }
            >
              {action.label}
            </Button>
          }
        />

        <PageColumns gap="loose">
          <PageColumn>
            <SettingsSection title={t({ id: 'library.statusLabel', message: 'Status' })}>
              <output className="block text-sm font-medium text-foreground">
                {description.title}
              </output>
              <p className="mt-1 text-sm text-muted-foreground">{description.detail}</p>
            </SettingsSection>
          </PageColumn>
          <PageColumn>
            <SettingsSection title={t({ id: 'updates.thisVersion', message: 'This version' })}>
              <dl className="divide-y divide-border">
                <InfoRow
                  label={t({ id: 'diagnostics.about.version', message: 'Version' })}
                  value={state.currentVersion}
                />
                <InfoRow
                  label={t({ id: 'updates.channel', message: 'Channel' })}
                  value={updateChannel(state.currentVersion, i18n)}
                />
                <InfoRow
                  label={t({ id: 'updates.lastChecked', message: 'Last checked' })}
                  value={formatLastChecked(state.lastCheckedAt, i18n)}
                />
              </dl>
            </SettingsSection>
          </PageColumn>
        </PageColumns>
      </section>
    </PageContainer>
  );
}
