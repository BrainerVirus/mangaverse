import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { useLingui } from '@lingui/react/macro';
import {
  Button,
  Sheet,
  SheetBody,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  useStateReducer,
} from '@app/design-system';
import { Cloud, ShieldCheck } from '@app/design-system/icons';
import { SheetContent } from '@/components/LocalizedChrome';
import { LocaleScope } from '@/i18n/LocaleScope';
import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter.js';
import { useLocalDb, useLocalDbStatus } from '@/providers/local-db-provider.js';
import { readSyncConfig } from '../config.js';
import {
  readFirstSyncCompleted,
  readSyncPromptSeen,
  writeSyncPromptSeen,
} from '../first-sync-storage.js';
import { syncQueryKeys } from '../query-keys.js';
import { loadSyncOverview } from '../status.js';

const SKIP_PATHS = new Set([
  '/',
  '/invite',
  '/onboarding',
  '/profile',
  '/settings',
  '/design-system',
]);

/**
 * One-time sync configuration prompt shown once per device (desktop signed-out) or once per
 * signed-in account when end-to-end sync protection has never been configured. Never repeats
 * once answered or dismissed.
 */
export function SyncSetupPromptHost() {
  return (
    <LocaleScope>
      <LocalizedSyncSetupPromptHost />
    </LocaleScope>
  );
}

type PromptMode = 'desktop-connect' | 'protect-account';

function resolvePromptState(
  overview: Awaited<ReturnType<typeof loadSyncOverview>> | undefined,
  isDesktop: boolean,
): { readonly mode: PromptMode; readonly scopeKey: string } | null {
  if (overview === undefined || !overview.available) return null;
  if (isDesktop && !overview.signedIn) {
    return { mode: 'desktop-connect', scopeKey: 'desktop-device' };
  }
  if (overview.signedIn && overview.keySetupNeeded && overview.accountId !== null) {
    return { mode: 'protect-account', scopeKey: `account-${overview.accountId}` };
  }
  return null;
}

function SyncSetupPromptSheet({
  mode,
  onDismiss,
  onConfigure,
}: {
  readonly mode: PromptMode;
  readonly onDismiss: () => void;
  readonly onConfigure: () => void;
}) {
  const { t } = useLingui();
  const isProtect = mode === 'protect-account';
  const title = isProtect
    ? t({ id: 'sync.prompt.protectTitle', message: 'Finish setting up sync' })
    : t({ id: 'sync.prompt.connectTitle', message: 'Sync your shelf across devices?' });
  const description = isProtect
    ? t({
        id: 'sync.prompt.protectDescription',
        message:
          'Automatic sync is active. Visit your Profile to review connected devices and protect your synced library with end-to-end encryption.',
      })
    : t({
        id: 'sync.prompt.connectDescription',
        message:
          'Sign in once to keep your library, chapters read, and settings synced automatically between desktop and web.',
      });
  const ctaLabel = isProtect
    ? t({ id: 'sync.prompt.configure', message: 'Configure sync' })
    : t({ id: 'sync.prompt.setUp', message: 'Set up sync' });

  return (
    <Sheet
      open
      onOpenChange={(next) => {
        if (!next) onDismiss();
      }}
    >
      <SheetContent side="auto" layout="fixed" data-testid="sync-setup-prompt">
        <SheetHeader>
          <SheetTitle>
            <span className="flex items-center gap-2">
              {isProtect ? (
                <ShieldCheck aria-hidden="true" className="size-5 shrink-0 text-foreground" />
              ) : (
                <Cloud aria-hidden="true" className="size-5 shrink-0 text-foreground" />
              )}
              <span>{title}</span>
            </span>
          </SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <SheetBody>
          <p className="type-meta text-muted-foreground">
            {t({
              id: 'sync.prompt.oneTimeNote',
              message:
                'You’ll only see this reminder once. You can change sync settings anytime from Profile.',
            })}
          </p>
        </SheetBody>
        <SheetFooter>
          <Button type="button" variant="outline" onClick={onDismiss}>
            {t({ id: 'sync.prompt.later', message: 'Not now' })}
          </Button>
          <Button type="button" onClick={onConfigure}>
            {ctaLabel}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function LocalizedSyncSetupPromptHost() {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const queryClient = useQueryClient();
  const config = readSyncConfig();
  const isDesktop = hasDesktopBridge();
  const enabled =
    dbStatus === 'ready' && db !== null && config !== null && !SKIP_PATHS.has(pathname);

  const overviewQuery = useQuery({
    queryKey: syncQueryKeys.overview(),
    queryFn: () => loadSyncOverview(db, config !== null),
    enabled,
  });

  const resolved = resolvePromptState(overviewQuery.data, isDesktop);
  const accountId = overviewQuery.data?.accountId ?? null;

  const firstSyncSeenQuery = useQuery({
    queryKey: ['sync', 'first-session-completed', accountId] as const,
    queryFn: () => readFirstSyncCompleted(accountId!),
    enabled: enabled && resolved?.mode === 'protect-account' && accountId !== null,
    staleTime: Infinity,
  });

  const promptSeenQuery = useQuery({
    queryKey: ['sync', 'setup-prompt-seen', resolved?.scopeKey ?? null] as const,
    queryFn: () => readSyncPromptSeen(resolved!.scopeKey),
    enabled: enabled && resolved !== null,
    staleTime: Infinity,
  });

  const [dismissedScopeKey, setDismissedScopeKey] = useStateReducer<string | null, string | null>(
    (_, next) => next,
    null,
  );

  const ready =
    resolved !== null &&
    dismissedScopeKey !== resolved.scopeKey &&
    promptSeenQuery.data === false &&
    (resolved.mode === 'desktop-connect' || firstSyncSeenQuery.data === true);

  if (!ready || resolved === null) return null;

  const markSeen = () => {
    setDismissedScopeKey(resolved.scopeKey);
    void writeSyncPromptSeen(resolved.scopeKey);
    queryClient.setQueryData(['sync', 'setup-prompt-seen', resolved.scopeKey], true);
  };

  const openProfile = () => {
    markSeen();
    void navigate({ to: '/profile' });
  };

  return (
    <SyncSetupPromptSheet mode={resolved.mode} onDismiss={markSeen} onConfigure={openProfile} />
  );
}
