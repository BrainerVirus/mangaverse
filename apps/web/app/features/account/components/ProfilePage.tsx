import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useLingui } from '@lingui/react/macro';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Fact,
  FactList,
  PageColumn,
  PageColumns,
  PageContainer,
  PageHeader,
  SettingsSection,
  ThemePet,
  buttonSizes,
  buttonVariants,
  cn,
} from '@app/design-system';
import { ArrowRight, RefreshCw, Shield, ShieldCheck } from '@app/design-system/icons';
import { summarizeLocalDatabase, type LocalDatabaseSummary } from '@/data/diagnostics-repository';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter.js';
import { useInviteList, type Invitee, type InviteAdminTransport } from '@/features/invites';
import {
  SyncSettingsSection,
  formatLastSync,
  loadSyncOverview,
  readSyncConfig,
  runSyncNow,
  syncQueryKeys,
  type SyncOverview,
} from '@/features/sync';
import { getThemePreset, isThemePresetId } from '@/features/theme/presets.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { actionFailureMessage, feedback } from '@/lib/app-feedback.js';
import { useActivePet } from '@/lib/use-active-pet.js';
import { useTheme } from '@/providers/theme-provider';

export interface ProfilePageProps {
  readonly db: LocalDataHandle | null;
  readonly dbReady: boolean;
  readonly inviteTransport: InviteAdminTransport | null;
  readonly isDesktop?: boolean;
}

function ProfileIdentityCard({
  overview,
  isOwner,
  isDesktop,
  isSyncing,
  onSyncNow,
}: {
  readonly overview: SyncOverview | undefined;
  readonly isOwner: boolean;
  readonly isDesktop: boolean;
  readonly isSyncing: boolean;
  readonly onSyncNow: () => void;
}) {
  const { t } = useLingui();
  const pet = useActivePet();
  const signedIn = overview?.signedIn === true;
  const displayName =
    overview?.email ??
    (isDesktop
      ? t({ id: 'profile.localAccount', message: 'Local device' })
      : t({ id: 'profile.guestAccount', message: 'Not signed in' }));

  return (
    <Card>
      <CardContent>
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-4">
            <div
              aria-hidden="true"
              className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-box edge bg-muted [&_svg]:size-14"
            >
              <ThemePet scene="pet" size={280} decorative {...(pet === undefined ? {} : { pet })} />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <h2 className="type-heading text-foreground break-all">{displayName}</h2>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant={signedIn ? 'secondary' : 'outline'}>
                  {signedIn
                    ? t({ id: 'profile.badge.autoSync', message: 'Auto-sync active' })
                    : t({ id: 'profile.badge.localOnly', message: 'Local only' })}
                </Badge>
                {overview?.encrypted === true ? (
                  <Badge variant="outline">
                    <ShieldCheck aria-hidden="true" className="size-3.5 text-success" />
                    {t({ id: 'profile.badge.encrypted', message: 'Encrypted' })}
                  </Badge>
                ) : null}
                {isOwner ? (
                  <Badge variant="default">
                    <Shield aria-hidden="true" className="size-3.5" />
                    {t({ id: 'profile.badge.admin', message: 'Admin' })}
                  </Badge>
                ) : null}
              </div>
              {signedIn ? (
                <p className="type-meta text-muted-foreground">
                  {t({ id: 'sync.last', message: 'Last synced' })}:{' '}
                  {formatLastSync(overview.lastSyncedAt, undefined, {
                    never: t({ id: 'sync.never', message: 'Never' }),
                    justNow: t({ id: 'sync.justNow', message: 'Just now' }),
                  })}
                </p>
              ) : null}
            </div>
          </div>
          {signedIn && !overview.generationStopped ? (
            <div className="flex">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSyncing}
                onClick={onSyncNow}
              >
                <RefreshCw aria-hidden="true" className={isSyncing ? 'animate-spin' : undefined} />
                {isSyncing
                  ? t({ id: 'sync.syncing', message: 'Syncing…' })
                  : t({ id: 'sync.now', message: 'Sync now' })}
              </Button>
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

function ReadingOverviewSection({
  summary,
  themeName,
}: {
  readonly summary: LocalDatabaseSummary | undefined;
  readonly themeName: string;
}) {
  const { t } = useLingui();
  return (
    <SettingsSection
      title={t({ id: 'profile.overview.title', message: 'Reading overview' })}
      description={t({
        id: 'profile.overview.description',
        message: 'A live snapshot of what is saved in your library.',
      })}
    >
      <FactList>
        <Fact term={t({ id: 'profile.overview.titles', message: 'Library titles' })}>
          {summary === undefined ? '—' : summary.libraryEntryCount}
        </Fact>
        <Fact term={t({ id: 'profile.overview.categories', message: 'Categories' })}>
          {summary === undefined ? '—' : summary.categoryCount}
        </Fact>
        <Fact term={t({ id: 'profile.overview.shops', message: 'Installed shops' })}>
          {summary === undefined ? '—' : summary.installedExtensionCount}
        </Fact>
        <Fact term={t({ id: 'profile.overview.theme', message: 'Active theme' })}>{themeName}</Fact>
      </FactList>
    </SettingsSection>
  );
}

function OwnerAdminSection({ invitees }: { readonly invitees: readonly Invitee[] }) {
  const { t } = useLingui();
  const activeCount = invitees.filter((row) => row.status === 'active').length;
  const pendingCount = invitees.filter((row) => row.status === 'invited').length;
  const disabledCount = invitees.filter((row) => row.status === 'disabled').length;
  const otherCount = invitees.length - activeCount - pendingCount - disabledCount;

  return (
    <SettingsSection
      title={t({ id: 'profile.admin.title', message: 'Admin panel' })}
      description={t({
        id: 'profile.admin.description',
        message: 'Manage invited readers, send new invitations, or revoke access.',
      })}
    >
      <div className="flex flex-col gap-4">
        <FactList>
          <Fact term={t({ id: 'profile.admin.totalUsers', message: 'Total users' })}>
            {invitees.length}
          </Fact>
          <Fact term={t({ id: 'profile.admin.activeUsers', message: 'Active' })}>
            {activeCount}
          </Fact>
          <Fact term={t({ id: 'profile.admin.pendingInvites', message: 'Pending invites' })}>
            {pendingCount}
          </Fact>
          <Fact term={t({ id: 'profile.admin.disabledUsers', message: 'Disabled' })}>
            {disabledCount}
          </Fact>
          {otherCount > 0 ? (
            <Fact term={t({ id: 'invites.summary.other', message: 'Other' })}>{otherCount}</Fact>
          ) : null}
        </FactList>
        <div>
          <Link to="/advanced/invites" className={cn(buttonVariants.default, buttonSizes.default)}>
            {t({ id: 'profile.admin.openPanel', message: 'Manage users & invites' })}
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
      </div>
    </SettingsSection>
  );
}

/**
 * Dedicated User Profile page: identity & active theme mascot, live reading stats, full automatic
 * sync & connected-device management, and the owner-only Admin Panel entry.
 */
export function ProfilePage(props: ProfilePageProps) {
  return (
    <LocaleScope>
      <LocalizedProfilePage {...props} />
    </LocaleScope>
  );
}

function LocalizedProfilePage({
  db,
  dbReady,
  inviteTransport,
  isDesktop = hasDesktopBridge(),
}: ProfilePageProps) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const config = readSyncConfig();
  const { settings: themeSettings } = useTheme();
  const themeName = isThemePresetId(themeSettings.themeId)
    ? getThemePreset(themeSettings.themeId).name
    : themeSettings.themeId;

  const overviewQuery = useQuery({
    queryKey: syncQueryKeys.overview(),
    queryFn: () => loadSyncOverview(db, config !== null),
    enabled: dbReady,
  });

  const summaryQuery = useQuery({
    queryKey: ['profile', 'local-summary'] as const,
    queryFn: () => summarizeLocalDatabase(db!),
    enabled: dbReady && db !== null,
  });

  const invitesQuery = useInviteList(inviteTransport);
  const ownerInvites = invitesQuery.data?.ok === true ? invitesQuery.data.value.invitees : null;

  const syncMutation = useMutation({
    mutationFn: () => runSyncNow(db!, config!),
    onSuccess: (outcome) => {
      if (outcome.kind === 'failed') {
        feedback.onFailure(new Error(outcome.message), {
          source: 'profile-sync',
          feedback: { surface: 'toast', message: outcome.message },
        });
      }
    },
    onError: (error) => {
      feedback.onFailure(error, {
        source: 'profile-sync',
        feedback: {
          surface: 'toast',
          message: actionFailureMessage(
            error,
            t({ id: 'sync.firstSession.unreachable', message: 'Could not reach sync right now.' }),
          ),
        },
      });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: ['profile', 'local-summary'] });
    },
  });

  const title = t({ id: 'profile.title', message: 'Profile' });

  return (
    <PageContainer variant="read" columns={2}>
      <section aria-label={title} className="flex flex-col gap-6">
        <PageHeader
          title={title}
          description={t({
            id: 'profile.description',
            message: 'Your account, automatic sync, connected devices, and reading overview.',
          })}
        />

        <PageColumns>
          <PageColumn>
            <ProfileIdentityCard
              overview={overviewQuery.data}
              isOwner={ownerInvites !== null}
              isDesktop={isDesktop}
              isSyncing={syncMutation.isPending}
              onSyncNow={() => {
                if (db !== null && config !== null) syncMutation.mutate();
              }}
            />
            <ReadingOverviewSection summary={summaryQuery.data} themeName={themeName} />
            {ownerInvites !== null ? <OwnerAdminSection invitees={ownerInvites} /> : null}
          </PageColumn>
          <PageColumn>
            <SyncSettingsSection db={db} dbReady={dbReady} isDesktop={isDesktop} />
          </PageColumn>
        </PageColumns>
      </section>
    </PageContainer>
  );
}
