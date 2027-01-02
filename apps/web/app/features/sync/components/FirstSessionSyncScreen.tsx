import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from '@tanstack/react-router';
import { useLingui } from '@lingui/react/macro';
import { Button, ThemePet, cn, useStateReducer } from '@app/design-system';
import { CircleCheck, RefreshCw } from '@app/design-system/icons';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useActivePet } from '@/lib/use-active-pet.js';
import { useLocalDb, useLocalDbStatus } from '@/providers/local-db-provider.js';
import { runSyncNow } from '../actions.js';
import { readSyncConfig } from '../config.js';
import { readFirstSyncCompleted, writeFirstSyncCompleted } from '../first-sync-storage.js';
import { syncQueryKeys } from '../query-keys.js';
import { loadSyncOverview } from '../status.js';

export type FirstSyncPhase = 'syncing' | 'done' | 'error';

export interface FirstSessionSyncScreenProps {
  readonly phase: FirstSyncPhase;
  readonly summary?: string | undefined;
  readonly errorMessage?: string | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly onContinue: () => void;
}

const SKIP_PATHS = new Set(['/', '/invite', '/onboarding', '/design-system']);
const AUTO_ADVANCE_MS = 1_500;

/** 12 deterministic GPU confetti pieces (matches DESIGN.md §5's ≤12 simultaneous element cap). */
const CONFETTI_PIECES = [
  'confetti-piece-0 bg-primary',
  'confetti-piece-1 bg-accent',
  'confetti-piece-2 bg-success',
  'confetti-piece-3 bg-warning',
  'confetti-piece-4 bg-primary',
  'confetti-piece-5 bg-success',
  'confetti-piece-6 bg-accent',
  'confetti-piece-7 bg-warning',
  'confetti-piece-8 bg-primary',
  'confetti-piece-9 bg-success',
  'confetti-piece-10 bg-accent',
  'confetti-piece-11 bg-warning',
] as const;

function waitForDelay(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function SyncConfetti() {
  return (
    <div
      aria-hidden="true"
      data-testid="first-sync-confetti"
      className="pointer-events-none absolute inset-0 overflow-hidden motion-reduce:hidden"
    >
      {CONFETTI_PIECES.map((pieceClass, index) => (
        <span
          key={pieceClass}
          className={cn(
            'animate-sync-confetti absolute top-1/2 left-1/2 rounded-badge',
            index % 2 === 0 ? 'size-2.5' : 'h-2 w-3.5',
            pieceClass,
          )}
        />
      ))}
    </div>
  );
}

/**
 * Full-viewport blocking first-session sync screen featuring the active theme mascot, a GPU
 * progress indicator, a confetti celebration on completion (omitted under reduced motion), and
 * graceful offline/error recovery so a reader is never trapped.
 */
export function FirstSessionSyncScreen(props: FirstSessionSyncScreenProps) {
  return (
    <LocaleScope>
      <LocalizedFirstSessionSyncScreen {...props} />
    </LocaleScope>
  );
}

function FirstSyncStatusAction({
  phase,
  onRetry,
  onContinue,
}: Pick<FirstSessionSyncScreenProps, 'phase' | 'onRetry' | 'onContinue'>) {
  const { t } = useLingui();

  if (phase === 'syncing') {
    return (
      <div className="h-1.5 w-56 overflow-hidden rounded-badge bg-muted">
        <progress
          aria-label={t({ id: 'sync.firstSession.progressLabel', message: 'Sync progress' })}
          className="sr-only"
        />
        <div
          aria-hidden="true"
          className="animate-sync-progress h-full w-1/2 rounded-badge bg-primary motion-reduce:w-full motion-reduce:animate-none"
        />
      </div>
    );
  }

  if (phase === 'done') {
    return (
      <Button size="lg" onClick={onContinue}>
        {t({ id: 'sync.firstSession.startReading', message: 'Start reading' })}
      </Button>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      {onRetry !== undefined ? (
        <Button size="lg" onClick={onRetry}>
          <RefreshCw aria-hidden="true" />
          {t({ id: 'sync.firstSession.retry', message: 'Retry sync' })}
        </Button>
      ) : null}
      <Button size="lg" variant="outline" onClick={onContinue}>
        {t({ id: 'sync.firstSession.continue', message: 'Continue to app' })}
      </Button>
    </div>
  );
}

function useFirstSyncCopy(
  phase: FirstSyncPhase,
  summary: string | undefined,
  errorMessage: string | undefined,
): { readonly heading: string; readonly body: string } {
  const { t } = useLingui();
  if (phase === 'done') {
    return {
      heading: t({ id: 'sync.firstSession.doneTitle', message: 'All synced!' }),
      body:
        summary ??
        t({
          id: 'sync.firstSession.doneBody',
          message: 'Your shelf, reading progress, and preferences are ready on this device.',
        }),
    };
  }
  if (phase === 'error') {
    return {
      heading: t({ id: 'sync.firstSession.errorTitle', message: 'Couldn’t finish first sync' }),
      body:
        errorMessage ??
        t({
          id: 'sync.firstSession.errorBody',
          message:
            'We couldn’t reach your account right now. You can retry now or continue and let automatic sync finish in the background.',
        }),
    };
  }
  return {
    heading: t({ id: 'sync.firstSession.syncingTitle', message: 'Syncing your library…' }),
    body: t({
      id: 'sync.firstSession.syncingBody',
      message:
        'Bringing your library, reading progress, and settings onto this device. This only takes a moment.',
    }),
  };
}

function LocalizedFirstSessionSyncScreen({
  phase,
  summary,
  errorMessage,
  onRetry,
  onContinue,
}: FirstSessionSyncScreenProps) {
  const pet = useActivePet();
  const { heading, body } = useFirstSyncCopy(phase, summary, errorMessage);
  const attachModal = useCallback((node: HTMLDialogElement | null) => {
    if (node === null) return;
    if (typeof node.showModal === 'function') {
      if (!node.open) node.showModal();
    } else {
      node.setAttribute('open', '');
    }
    return () => {
      if (typeof node.close === 'function' && node.open) {
        node.close();
      } else {
        node.removeAttribute('open');
      }
    };
  }, []);

  return (
    <dialog
      ref={attachModal}
      aria-modal="true"
      aria-label={heading}
      data-testid="first-session-sync"
      data-phase={phase}
      onCancel={(event) => {
        event.preventDefault();
        if (phase !== 'syncing') onContinue();
      }}
      className="fixed inset-0 z-50 m-0 flex size-full max-h-none max-w-none items-center justify-center border-0 bg-background px-6 py-10 text-foreground backdrop:bg-background"
    >
      <div className="relative flex w-full max-w-md flex-col items-center gap-6 text-center">
        {phase === 'done' ? <SyncConfetti /> : null}

        <div className="relative flex items-center justify-center">
          <ThemePet
            scene={phase === 'error' ? 'error' : 'welcome'}
            size={280}
            decorative
            {...(pet === undefined ? {} : { pet })}
          />
        </div>

        <div className="flex flex-col items-center gap-2">
          <h2 className="type-display-lg flex items-center gap-2 text-foreground">
            {phase === 'done' ? (
              <CircleCheck aria-hidden="true" className="size-6 shrink-0 text-success" />
            ) : null}
            <span>{heading}</span>
          </h2>
          <p className="type-body max-w-prose text-muted-foreground">{body}</p>
        </div>

        <FirstSyncStatusAction phase={phase} onRetry={onRetry} onContinue={onContinue} />
      </div>
    </dialog>
  );
}

interface HostControlState {
  readonly attempt: number;
  readonly dismissedAccountId: string | null;
}

type HostControlEvent =
  | { readonly type: 'retry' }
  | { readonly type: 'dismiss'; readonly accountId: string };

function hostControlReducer(state: HostControlState, event: HostControlEvent): HostControlState {
  switch (event.type) {
    case 'retry':
      return { ...state, attempt: state.attempt + 1 };
    case 'dismiss':
      return { ...state, dismissedAccountId: event.accountId };
  }
}

function resolveFirstSyncOutcome(
  outcome: Awaited<ReturnType<typeof runSyncNow>> | undefined,
  isError: boolean,
  messages: { readonly paused: string; readonly unreachable: string },
): { readonly phase: FirstSyncPhase | 'signed-out'; readonly errorMessage?: string } {
  if (isError) return { phase: 'error', errorMessage: messages.unreachable };
  if (outcome === undefined) return { phase: 'syncing' };
  if (outcome.kind === 'synced') return { phase: 'done' };
  if (outcome.kind === 'signed-out') return { phase: 'signed-out' };
  return {
    phase: 'error',
    errorMessage: outcome.kind === 'failed' ? outcome.message : messages.paused,
  };
}

/**
 * Shell host that blocks once per signed-in account on a device until the first sync pass finishes,
 * celebrates with the mascot + confetti, and records completion in localStorage only upon dismissal
 * so follow-up prompts never overlap the celebration.
 */
export function FirstSessionSyncHost() {
  return (
    <LocaleScope>
      <LocalizedFirstSessionSyncHost />
    </LocaleScope>
  );
}

function isFirstSyncNeeded(params: {
  readonly enabled: boolean;
  readonly accountId: string | null;
  readonly seen: boolean | undefined;
  readonly dismissedAccountId: string | null;
  readonly keyNeeded: boolean | undefined;
  readonly lastSyncedAt: string | null | undefined;
}): boolean {
  return (
    params.enabled &&
    params.accountId !== null &&
    params.seen === false &&
    params.dismissedAccountId !== params.accountId &&
    params.keyNeeded !== true &&
    params.lastSyncedAt === null
  );
}

function LocalizedFirstSessionSyncHost() {
  const { t } = useLingui();
  const pathname = useLocation({ select: (location) => location.pathname });
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const queryClient = useQueryClient();
  const config = readSyncConfig();
  const enabled =
    dbStatus === 'ready' && db !== null && config !== null && !SKIP_PATHS.has(pathname);

  const overviewQuery = useQuery({
    queryKey: syncQueryKeys.overview(),
    queryFn: () => loadSyncOverview(db, config !== null),
    enabled,
  });

  const accountId = overviewQuery.data?.signedIn ? overviewQuery.data.accountId : null;
  const seenQuery = useQuery({
    queryKey: ['sync', 'first-session-completed', accountId] as const,
    queryFn: () => readFirstSyncCompleted(accountId!),
    enabled: enabled && accountId !== null,
    staleTime: Infinity,
  });

  const [control, dispatch] = useStateReducer(hostControlReducer, {
    attempt: 0,
    dismissedAccountId: null,
  });

  const needsFirstSync = isFirstSyncNeeded({
    enabled,
    accountId,
    seen: seenQuery.data,
    dismissedAccountId: control.dismissedAccountId,
    keyNeeded: overviewQuery.data?.keyNeeded,
    lastSyncedAt: overviewQuery.data?.lastSyncedAt,
  });

  const syncRunQuery = useQuery({
    queryKey: ['sync', 'first-session-run', accountId, control.attempt] as const,
    queryFn: () => runSyncNow(db!, config!),
    enabled: needsFirstSync,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });

  const resolved = resolveFirstSyncOutcome(syncRunQuery.data, syncRunQuery.isError, {
    paused: t({ id: 'sync.firstSession.paused', message: 'Sync is paused for this account.' }),
    unreachable: t({
      id: 'sync.firstSession.unreachable',
      message: 'Could not reach sync right now.',
    }),
  });

  const completeAndDismiss = useCallback(
    (targetAccountId: string) => {
      void writeFirstSyncCompleted(targetAccountId);
      queryClient.setQueryData(['sync', 'first-session-completed', targetAccountId], true);
      void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
      dispatch({ type: 'dismiss', accountId: targetAccountId });
    },
    [dispatch, queryClient],
  );

  // Auto-advance after celebrating so the reader lands in the app smoothly; the storage flag and
  // query cache are marked only once the celebration finishes so follow-up sheets never overlap.
  useQuery({
    queryKey: ['sync', 'first-session-auto-advance', accountId, control.attempt] as const,
    queryFn: async ({ signal }) => {
      const elapsed = await waitForDelay(AUTO_ADVANCE_MS, signal);
      if (elapsed && accountId !== null) {
        completeAndDismiss(accountId);
      }
      return elapsed;
    },
    enabled: needsFirstSync && resolved.phase === 'done',
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });

  if (!needsFirstSync || accountId === null || resolved.phase === 'signed-out') return null;

  return (
    <FirstSessionSyncScreen
      phase={resolved.phase}
      errorMessage={resolved.errorMessage}
      onRetry={() => dispatch({ type: 'retry' })}
      onContinue={() => completeAndDismiss(accountId)}
    />
  );
}
