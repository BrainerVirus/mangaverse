import { useRef } from 'react';
import { useGSAP } from '@gsap/react';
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
  'confetti-piece-12 bg-primary',
  'confetti-piece-13 bg-success',
] as const;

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

  return (
    <dialog
      open
      aria-modal="true"
      aria-label={heading}
      data-testid="first-session-sync"
      data-phase={phase}
      className="fixed inset-0 z-50 m-0 flex size-full max-h-none max-w-none items-center justify-center border-0 bg-background px-6 py-10 text-foreground"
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
          <h1 className="type-display-lg flex items-center gap-2 text-foreground">
            {phase === 'done' ? (
              <CircleCheck aria-hidden="true" className="size-6 shrink-0 text-success" />
            ) : null}
            <span>{heading}</span>
          </h1>
          <p className="type-body max-w-prose text-muted-foreground">{body}</p>
        </div>

        <FirstSyncStatusAction phase={phase} onRetry={onRetry} onContinue={onContinue} />
      </div>
    </dialog>
  );
}

interface HostState {
  readonly accountId: string | null;
  readonly phase: FirstSyncPhase | 'idle' | 'dismissed';
  readonly summary: string | undefined;
  readonly errorMessage: string | undefined;
  readonly attempt: number;
}

type HostEvent =
  | { readonly type: 'start'; readonly accountId: string }
  | { readonly type: 'retry' }
  | { readonly type: 'done'; readonly summary?: string | undefined }
  | { readonly type: 'error'; readonly message: string }
  | { readonly type: 'dismiss' };

const INITIAL_HOST: HostState = {
  accountId: null,
  phase: 'idle',
  summary: undefined,
  errorMessage: undefined,
  attempt: 0,
};

function hostReducer(state: HostState, event: HostEvent): HostState {
  switch (event.type) {
    case 'start':
      return {
        accountId: event.accountId,
        phase: 'syncing',
        summary: undefined,
        errorMessage: undefined,
        attempt: state.attempt + 1,
      };
    case 'retry':
      return {
        ...state,
        phase: 'syncing',
        errorMessage: undefined,
        attempt: state.attempt + 1,
      };
    case 'done':
      return { ...state, phase: 'done', summary: event.summary, errorMessage: undefined };
    case 'error':
      return { ...state, phase: 'error', errorMessage: event.message };
    case 'dismiss':
      return { ...state, phase: 'dismissed' };
  }
}

/**
 * Shell host that blocks once per signed-in account on a device until the first sync pass finishes,
 * celebrates with the mascot + confetti, and records completion in localStorage so later visits
 * enter the app immediately.
 */
export function FirstSessionSyncHost() {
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

  const [state, dispatch] = useStateReducer(hostReducer, INITIAL_HOST);
  const runningAttemptRef = useRef(0);

  const needsFirstSync =
    enabled &&
    accountId !== null &&
    seenQuery.data === false &&
    state.phase !== 'dismissed' &&
    overviewQuery.data?.keyNeeded !== true;

  useGSAP(
    () => {
      if (!needsFirstSync || accountId === null || config === null || db === null) return;
      if (state.accountId !== accountId || state.phase === 'idle') {
        dispatch({ type: 'start', accountId });
        return;
      }
      if (state.phase !== 'syncing' || runningAttemptRef.current === state.attempt) return;
      runningAttemptRef.current = state.attempt;

      let cancelled = false;
      void runSyncNow(db, config).then(
        (outcome) => {
          if (cancelled) return;
          void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
          if (outcome.kind === 'synced' || outcome.kind === 'signed-out') {
            void writeFirstSyncCompleted(accountId);
            queryClient.setQueryData(['sync', 'first-session-completed', accountId], true);
            dispatch({ type: 'done' });
            return;
          }
          dispatch({
            type: 'error',
            message:
              outcome.kind === 'failed' ? outcome.message : 'Sync is paused for this account.',
          });
        },
        () => {
          if (!cancelled) {
            dispatch({
              type: 'error',
              message: 'Could not reach sync right now.',
            });
          }
        },
      );
      return () => {
        cancelled = true;
      };
    },
    { dependencies: [needsFirstSync, accountId, state.accountId, state.phase, state.attempt] },
  );

  useGSAP(
    () => {
      if (state.phase !== 'done') return;
      const timer = setTimeout(() => dispatch({ type: 'dismiss' }), AUTO_ADVANCE_MS);
      return () => clearTimeout(timer);
    },
    { dependencies: [state.phase] },
  );

  if (state.phase === 'idle' || state.phase === 'dismissed') return null;
  if (!needsFirstSync && state.phase !== 'done') return null;

  const finishAndDismiss = () => {
    if (accountId !== null) {
      void writeFirstSyncCompleted(accountId);
      queryClient.setQueryData(['sync', 'first-session-completed', accountId], true);
    }
    dispatch({ type: 'dismiss' });
  };

  return (
    <FirstSessionSyncScreen
      phase={state.phase}
      summary={state.summary}
      errorMessage={state.errorMessage}
      onRetry={() => dispatch({ type: 'retry' })}
      onContinue={finishAndDismiss}
    />
  );
}
