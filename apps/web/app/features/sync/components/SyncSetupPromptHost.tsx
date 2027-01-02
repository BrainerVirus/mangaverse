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
import { ShieldCheck } from '@app/design-system/icons';
import { SheetContent } from '@/components/LocalizedChrome';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useLocalDb, useLocalDbStatus } from '@/providers/local-db-provider.js';
import { readSyncConfig } from '../config.js';
import {
  readFirstSyncCompleted,
  readSyncPromptSeen,
  writeSyncPromptSeen,
} from '../first-sync-storage.js';
import { syncQueryKeys } from '../query-keys.js';
import { loadSyncOverview } from '../status.js';

/** Only prompt on top-level home routes so deep links, search, reader, and settings stay calm. */
const PROMPT_PATHS = new Set(['/library', '/discover']);

/**
 * One-time sync configuration prompt shown once per signed-in account when end-to-end sync
 * protection has never been configured. Never repeats once answered or dismissed, and never
 * interrupts signed-out local-only desktop sessions, offline reading, or utility pages.
 */
export function SyncSetupPromptHost() {
  return (
    <LocaleScope>
      <LocalizedSyncSetupPromptHost />
    </LocaleScope>
  );
}

function resolvePromptScopeKey(
  overview: Awaited<ReturnType<typeof loadSyncOverview>> | undefined,
): string | null {
  if (overview === undefined || !overview.available) return null;
  if (overview.signedIn && overview.keySetupNeeded && overview.accountId !== null) {
    return `account-${overview.accountId}`;
  }
  return null;
}

function SyncSetupPromptSheet({
  onDismiss,
  onConfigure,
}: {
  readonly onDismiss: () => void;
  readonly onConfigure: () => void;
}) {
  const { t } = useLingui();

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
              <ShieldCheck aria-hidden="true" className="size-5 shrink-0 text-foreground" />
              <span>
                {t({ id: 'sync.prompt.protectTitle', message: 'Finish setting up sync' })}
              </span>
            </span>
          </SheetTitle>
          <SheetDescription>
            {t({
              id: 'sync.prompt.protectDescription',
              message:
                'Automatic sync is active. Visit your Profile to review connected devices and protect your synced library with end-to-end encryption.',
            })}
          </SheetDescription>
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
            {t({ id: 'sync.prompt.configure', message: 'Configure sync' })}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function isSyncSetupPromptEligible(params: {
  readonly dbReady: boolean;
  readonly hasDb: boolean;
  readonly hasConfig: boolean;
  readonly pathname: string;
}): boolean {
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  return (
    isOnline &&
    params.dbReady &&
    params.hasDb &&
    params.hasConfig &&
    PROMPT_PATHS.has(params.pathname)
  );
}

function isSyncSetupPromptReady(params: {
  readonly enabled: boolean;
  readonly scopeKey: string | null;
  readonly dismissedScopeKey: string | null;
  readonly promptSeen: boolean | undefined;
  readonly firstSyncSeen: boolean | undefined;
}): boolean {
  return (
    params.enabled &&
    params.scopeKey !== null &&
    params.dismissedScopeKey !== params.scopeKey &&
    params.promptSeen === false &&
    params.firstSyncSeen === true
  );
}

function LocalizedSyncSetupPromptHost() {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const queryClient = useQueryClient();
  const config = readSyncConfig();
  const enabled = isSyncSetupPromptEligible({
    dbReady: dbStatus === 'ready',
    hasDb: db !== null,
    hasConfig: config !== null,
    pathname,
  });

  const overviewQuery = useQuery({
    queryKey: syncQueryKeys.overview(),
    queryFn: () => loadSyncOverview(db, config !== null),
    enabled,
  });

  const scopeKey = resolvePromptScopeKey(overviewQuery.data);
  const accountId = overviewQuery.data?.accountId ?? null;

  const firstSyncSeenQuery = useQuery({
    queryKey: ['sync', 'first-session-completed', accountId] as const,
    queryFn: () => readFirstSyncCompleted(accountId!),
    enabled: enabled && scopeKey !== null && accountId !== null,
    staleTime: Infinity,
  });

  const promptSeenQuery = useQuery({
    queryKey: ['sync', 'setup-prompt-seen', scopeKey] as const,
    queryFn: () => readSyncPromptSeen(scopeKey!),
    enabled: enabled && scopeKey !== null,
    staleTime: Infinity,
  });

  const [dismissedScopeKey, setDismissedScopeKey] = useStateReducer<string | null, string | null>(
    (_, next) => next,
    null,
  );

  const ready = isSyncSetupPromptReady({
    enabled,
    scopeKey,
    dismissedScopeKey,
    promptSeen: promptSeenQuery.data,
    firstSyncSeen: firstSyncSeenQuery.data,
  });

  if (!ready || scopeKey === null) return null;

  const markSeen = () => {
    setDismissedScopeKey(scopeKey);
    void writeSyncPromptSeen(scopeKey);
    queryClient.setQueryData(['sync', 'setup-prompt-seen', scopeKey], true);
  };

  const openProfile = () => {
    markSeen();
    void navigate({ to: '/profile' });
  };

  return <SyncSetupPromptSheet onDismiss={markSeen} onConfigure={openProfile} />;
}
