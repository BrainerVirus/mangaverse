import { useEffect, useRef } from 'react';
import { useLocation, useNavigate, useRouter, useRouterState } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode, RefObject } from 'react';
import {
  fetchOnboardingState,
  isOnboardingFinished,
  onboardingQueryKeys,
} from '@/features/onboarding/index.js';
import { safeInternalPath } from '@/features/landing/paths.js';
import { readSyncConfig } from '@/features/sync/config.js';
import { syncQueryKeys } from '@/features/sync/query-keys.js';
import { loadSyncOverview, type SyncOverview } from '@/features/sync/status.js';

import { accountGateRequired } from '../lib/account-gate.js';
import { localDataProbe } from '../lib/local-data-probe.js';
import { rememberAccountResumeTarget, takeAccountResumeTarget } from '../lib/account-resume.js';
import { writeOnboardingCookie, type OnboardingCookie } from '../lib/onboarding-cookie.js';
import { subscribeSyncSessionChanged } from '../lib/sync-session-signal.js';
import { waitForSyncPassSettled } from '../lib/sync-pass-status.js';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';
import { LaunchSlowBar, LaunchSplash } from './LaunchSplash.js';

/** The `redirect` search param kept by the landing across a sign-in round trip. */
function redirectTargetOf(search: unknown): string | null {
  if (search === null || typeof search !== 'object') return null;
  return safeInternalPath((search as { redirect?: unknown }).redirect);
}

type GateNavigate = ReturnType<typeof useNavigate>;

interface GateDecision {
  readonly accountGate: boolean;
  /** The account the local session belongs to; null when signed out. */
  readonly accountId: string | null;
  /** The account this profile last signed in with; scopes a cold-load hand-off. */
  readonly lastAccountId: string | null;
  /** A signed-out visitor (or a database that cannot prove a session). */
  readonly blocked: boolean;
  readonly dbAnswered: boolean;
  readonly dbFinished: boolean;
  readonly isLandingRoute: boolean;
  readonly isOnboardingRoute: boolean;
  readonly keyNeeded: boolean;
  /** A signed-in local profile awaits the first remote completion pull before routing. */
  readonly onboardingCheckPending: boolean;
  readonly offerLanding: boolean;
  readonly pathname: string;
  readonly probeFresh: boolean;
  readonly redirectTarget: string | null;
  /**
   * On `/` while neither the database nor the probe has said whether anyone is signed in. An
   * invite link never waits: it is for whoever opened it, and hidden it could not take focus.
   */
  readonly launching: boolean;
  /** Neither the database nor the probe has said whether anyone is signed in. */
  readonly undecided: boolean;
  readonly showWelcome: boolean;
  readonly signedIn: boolean;
}

interface GateInputs {
  readonly accountGate: boolean;
  readonly dbAnswered: boolean;
  readonly dbError: boolean;
  readonly dbFinished: boolean;
  readonly initialCookie: OnboardingCookie | null;
  readonly isLandingRoute: boolean;
  readonly isOnboardingRoute: boolean;
  readonly onboardingCheckPending: boolean;
  readonly pathname: string;
  readonly probeFresh: boolean;
  readonly redirectTarget: string | null;
  readonly session: SyncOverview | undefined;
}

/**
 * Everything the gate routes and paints on, derived once from the query results so
 * the component itself only calls helpers.
 */
function decideGate(input: GateInputs): GateDecision {
  const signedIn = input.session?.signedIn === true;
  const blocked = input.dbError || (input.session === undefined ? input.probeFresh : !signedIn);
  const undecided = input.session === undefined && !blocked;
  // Before the database answers, the cookie decides the first paint. After it
  // answers, the database is authoritative and a mismatch is corrected in place.
  const firstPaint = input.dbAnswered ? !input.dbFinished : input.initialCookie !== 'done';
  return {
    accountGate: input.accountGate,
    accountId: input.session?.accountId ?? null,
    lastAccountId: input.session?.lastAccountId ?? null,
    blocked,
    dbAnswered: input.dbAnswered,
    dbFinished: input.dbFinished,
    isLandingRoute: input.isLandingRoute,
    isOnboardingRoute: input.isOnboardingRoute,
    keyNeeded: input.session?.keyNeeded === true,
    onboardingCheckPending: input.onboardingCheckPending,
    offerLanding: input.isLandingRoute && !signedIn,
    pathname: input.pathname,
    probeFresh: input.probeFresh,
    redirectTarget: input.redirectTarget,
    launching: input.pathname === '/' && undecided,
    undecided,
    showWelcome: !input.isOnboardingRoute && firstPaint,
    signedIn,
  };
}

interface AccountGateRouting {
  readonly accountId: string | null;
  /** The account this profile last signed in with; scopes a cold-load hand-off. */
  readonly lastAccountId: string | null;
  readonly blocked: boolean;
  readonly dbAnswered: boolean;
  readonly dbFinished: boolean;
  readonly isLandingRoute: boolean;
  readonly isOnboardingRoute: boolean;
  readonly keyNeeded: boolean;
  readonly onboardingCheckPending: boolean;
  readonly navigate: GateNavigate;
  readonly pathname: string;
  readonly redirectTarget: string | null;
  readonly signedIn: boolean;
  readonly leftLandingRef: { current: boolean };
  readonly dbFinishedSeenRef: { current: boolean };
}

/**
 * Where a re-authenticated visitor continues, in precedence order.
 *
 * - A route recorded for *another* account is discarded with it (spec §S6: never
 *   hand one account's private path to another), and the URL's `redirect` is
 *   ignored for the same reason: it belonged to the ended session.
 * - The URL's `redirect` is the cold signed-out deep link (a pathname only, see
 *   `safeInternalPath`) and still wins over a stale same-account record, so a
 *   deliberate deep link is not overtaken by an older hand-off.
 * - A same-account record left by an expiry this tab saw (the `redirect` is the
 *   same path anyway) is the fallback named by §S6.
 */
function landingDestination(
  state: Pick<AccountGateRouting, 'accountId' | 'dbFinished' | 'redirectTarget'>,
): string {
  const fallback = state.dbFinished ? '/discover' : '/onboarding';
  const resume =
    state.accountId === null
      ? ({ kind: 'none' } as const)
      : takeAccountResumeTarget(state.accountId);
  if (resume.kind === 'other-account') return fallback;
  if (state.redirectTarget !== null) return state.redirectTarget;
  return resume.kind === 'match' ? resume.path : fallback;
}

/**
 * The web account gate's routing, kept out of the component so the hook's effect
 * stays a call: a signed-out visitor hands their path to the landing, and a signed-in
 * one is handed on to the preserved destination, setup or Discover.
 */
function routeAccountGate(state: AccountGateRouting): void {
  if (state.blocked) {
    // A sign-out (or an expired session) ends the previous hand-off: the next
    // sign-in at `/` must reach its preserved destination again.
    state.leftLandingRef.current = false;
    // The landing is already on screen; sending the visitor to `/` from `/` would
    // only loop, and a stale match must not overwrite the preserved path with `/`
    // while the index route of a just-issued redirect is still loading.
    if (!state.isLandingRoute && state.pathname !== '/') {
      // A cold load can find the session already gone (another tab expired it, or the
      // browser restored after it ended). This profile still knows which account last
      // signed in here, so the route being turned away is scoped to it instead of being
      // left for whoever signs in next.
      if (state.lastAccountId !== null) {
        rememberAccountResumeTarget(state.lastAccountId, state.pathname);
      }
      void state.navigate({
        to: '/',
        search: { signIn: true, redirect: state.pathname },
        replace: true,
      });
    }
    return;
  }
  if (!state.signedIn) return;
  // A device signing into an encrypted account opens its key on the landing/invite surface
  // before moving on to onboarding or Discover.
  if (state.isLandingRoute && state.keyNeeded) return;
  // A fresh tab/browser with a signed-in session must read the account's remote completion
  // before this gate routes it, so setup never flashes for an onboarded account.
  if (state.onboardingCheckPending) return;

  if (state.isLandingRoute) {
    if (!state.dbAnswered || state.leftLandingRef.current) return;
    const destination = landingDestination(state);
    if (destination === state.pathname) return;
    state.leftLandingRef.current = true;
    void state.navigate({ to: destination, replace: true });
    return;
  }

  // Off the entry: the next visit to `/` is a new launch and goes to Discover again.
  state.leftLandingRef.current = false;
  if (!state.dbAnswered) return;
  writeOnboardingCookie(state.dbFinished || state.dbFinishedSeenRef.current ? 'done' : 'setup');
  if (state.dbFinished) {
    state.dbFinishedSeenRef.current = true;
    return;
  }
  if (state.dbFinishedSeenRef.current) return;
  if (state.isOnboardingRoute) return;
  void state.navigate({ to: '/onboarding', replace: true });
}

interface DesktopGateRouting {
  readonly dbAnswered: boolean;
  readonly dbFinished: boolean;
  readonly isLandingRoute: boolean;
  readonly isOnboardingRoute: boolean;
  readonly navigate: GateNavigate;
  readonly offerLanding: boolean;
  readonly pathname: string;
  readonly probeFresh: boolean;
  readonly probeRedirectFromRef: { current: string | null };
  readonly dbFinishedSeenRef: { current: boolean };
}

/** Electron and sync-less builds: the onboarding routing that predates the account gate. */
function routeDesktopGate(state: DesktopGateRouting): void {
  if (state.dbAnswered) {
    writeOnboardingCookie(state.dbFinished || state.dbFinishedSeenRef.current ? 'done' : 'setup');
    if (state.dbFinished) {
      state.dbFinishedSeenRef.current = true;
      const probeRedirectFrom = state.probeRedirectFromRef.current;
      state.probeRedirectFromRef.current = null;
      if (probeRedirectFrom !== null && state.isOnboardingRoute) {
        void state.navigate({ to: probeRedirectFrom, replace: true });
      }
      return;
    }
    if (state.dbFinishedSeenRef.current) return;
    if (state.isOnboardingRoute) return;
    if (state.offerLanding) return;
    void state.navigate({ to: '/onboarding', replace: true });
    return;
  }

  // No stored snapshot: setup cannot have been completed on this browser.
  // Never once the database has answered finished this session.
  if (
    !state.isLandingRoute &&
    !state.dbFinishedSeenRef.current &&
    !state.isOnboardingRoute &&
    state.probeFresh
  ) {
    state.probeRedirectFromRef.current = state.pathname;
    writeOnboardingCookie('setup');
    void state.navigate({ to: '/onboarding', replace: true });
  }
}

interface OnboardingGateProps {
  readonly children: ReactNode;
  /** Server-rendered first-visit welcome; replaces the route until the DB answers. */
  readonly fallback: ReactNode;
  /** Routing hint from the request cookie; `null` when absent or unreadable. */
  readonly initialCookie: OnboardingCookie | null;
  /** Standalone web entry at `/`, not used for desktop or any deep link. */
  readonly landing?: ReactNode;
}

/** Reads the onboarding and account queries the gate decides on. */
function useGateDecision(landing: ReactNode, initialCookie: OnboardingCookie | null): GateDecision {
  const location = useLocation();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const queryClient = useQueryClient();
  const isLandingRoute = landing !== undefined;
  const isOnboardingRoute = !isLandingRoute && location.pathname.startsWith('/onboarding');
  const dbReady = dbStatus === 'ready' && db !== null;
  const accountGate = accountGateRequired();

  const onboardingQuery = useQuery({
    queryKey: onboardingQueryKeys.state(),
    queryFn: () => fetchOnboardingState(db!),
    enabled: dbReady,
  });

  // A browser that has never stored a snapshot is certainly signed out: it can be
  // sent to the landing before the SQLite worker and its WASM binary answer. Once
  // anything is stored, only the database can say whether a session exists.
  const localDataQuery = useQuery({
    queryKey: ['local-data-probe'],
    queryFn: localDataProbe,
    staleTime: Infinity,
    retry: false,
  });

  const dbAnswered = dbStatus === 'ready' && onboardingQuery.data !== undefined;
  const sessionQuery = useQuery({
    queryKey: syncQueryKeys.overview(),
    queryFn: () => loadSyncOverview(db, readSyncConfig() !== null),
    enabled: dbReady,
  });

  const session = sessionQuery.data;
  const signedIn = session?.signedIn === true;
  const dbFinished = dbAnswered && isOnboardingFinished(onboardingQuery.data);
  // A signed-in profile whose local row is unfinished waits for the account's first sync
  // pull, then rereads the onboarding row: remote completion wins before any setup route
  // or welcome frame (bounded so offline/failed sync falls back to local onboarding).
  const onboardingCheckQuery = useQuery({
    queryKey: syncQueryKeys.onboardingCheck(session?.accountId ?? null),
    queryFn: async () => {
      await waitForSyncPassSettled();
      const fresh = await fetchOnboardingState(db!);
      queryClient.setQueryData(onboardingQueryKeys.state(), fresh);
      return true;
    },
    enabled: accountGate && dbReady && dbAnswered && signedIn && !dbFinished,
    staleTime: Infinity,
    retry: false,
  });
  const onboardingCheckPending =
    accountGate && signedIn && dbAnswered && !dbFinished && onboardingCheckQuery.data !== true;

  return decideGate({
    accountGate,
    dbAnswered,
    dbError: dbStatus === 'error',
    dbFinished,
    initialCookie,
    isLandingRoute,
    isOnboardingRoute,
    onboardingCheckPending,
    pathname: location.pathname,
    probeFresh: localDataQuery.data === false,
    redirectTarget: redirectTargetOf(location.search),
    session,
  });
}

/**
 * Runs the gate's one routing effect for both modes. Answers the landing a signed-out visitor has
 * on screen, until the page after it has loaded.
 */
function useGateRouting(
  decision: GateDecision,
  landing: ReactNode,
  leavingEntry: boolean,
): Readonly<RefObject<ReactNode>> {
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();

  // Where the probe redirect below sent us away from, if anywhere. The probe
  // can read "fresh" while the database turns out finished (Electron's native
  // file, a browser that cannot enumerate OPFS/IndexedDB); when the database
  // answers finished, a probe-caused detour is undone instead of stranding an
  // onboarded user in setup. A direct /onboarding visit has no entry here.
  const probeRedirectFromRef = useRef<string | null>(null);

  // Once the database has answered finished this session, a later unfinished
  // answer can only be a stale refetch racing the skip/finish flush (WebKit
  // fallback under load): the row it read predates the durable write. The
  // latch keeps the gate from bouncing a just-finished user back into setup;
  // a reload re-reads the durable row either way.
  const dbFinishedSeenRef = useRef(false);

  // One hand-off per visit to `/`: a re-render before the navigation commits must
  // not start a second one.
  const leftLandingRef = useRef(false);

  const landingOnScreenRef = useRef<ReactNode>(undefined);

  // The last committed session, so a transition to signed-out can checkpoint
  // where this account was before the gate navigates away (spec §S6).
  const previousSessionRef = useRef<{
    readonly signedIn: boolean;
    readonly accountId: string | null;
    readonly pathname: string;
  }>({
    signedIn: decision.signedIn,
    accountId: decision.accountId,
    pathname: decision.pathname,
  });

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-redirect: redirecting, recording the routing hint and subscribing to cross-tab session changes are router/storage/external-signal side effects that may only fire after the onboarding/session queries resolve; navigating during render is not allowed.
  useEffect(() => {
    const previous = previousSessionRef.current;
    if (previous.signedIn && !decision.signedIn && previous.accountId !== null) {
      // The account that was reading here keeps its route: pathname only, so no
      // private query string reaches storage or a URL, and scoped to the account
      // so another account is never handed it. The chapter's page/offset is
      // already checkpointed by the local progress store.
      rememberAccountResumeTarget(previous.accountId, previous.pathname);
    }
    previousSessionRef.current = {
      signedIn: decision.signedIn,
      accountId: decision.accountId,
      pathname: decision.pathname,
    };

    // An expiry or revocation found by another tab (or this tab's own sync pass)
    // broadcasts through the session signal; re-reading the local overview closes
    // the private routes here instead of waiting for this tab's next pass.
    const unsubscribeSession = subscribeSyncSessionChanged(() => {
      void queryClient.invalidateQueries({ queryKey: syncQueryKeys.overview() });
      // A sign-in pass (or another tab's change) may have pulled the account completion.
      void queryClient.invalidateQueries({ queryKey: onboardingQueryKeys.all });
    });

    if (decision.accountGate) {
      // Only a visitor known to be signed out keeps the entry: a reader who was signed in all along
      // must not be left with an invite they could use up.
      if (decision.isLandingRoute && !decision.undecided && holdsLanding(decision)) {
        landingOnScreenRef.current = landing;
      } else if (!isEntryPath(decision.pathname) && !leavingEntry) {
        landingOnScreenRef.current = undefined;
      }
      // A returning reader is about to land on Discover: fetch its code beside the database.
      if (decision.launching && 'returning' in document.documentElement.dataset) {
        // A failed fetch is asked for again, and reported, by the navigation itself.
        router.loadRouteChunk(router.routesByPath['/discover'])?.catch(() => undefined);
      }
      routeAccountGate({
        accountId: decision.accountId,
        lastAccountId: decision.lastAccountId,
        blocked: decision.blocked,
        dbAnswered: decision.dbAnswered,
        dbFinished: decision.dbFinished,
        isLandingRoute: decision.isLandingRoute,
        isOnboardingRoute: decision.isOnboardingRoute,
        keyNeeded: decision.keyNeeded,
        onboardingCheckPending: decision.onboardingCheckPending,
        navigate,
        pathname: decision.pathname,
        redirectTarget: decision.redirectTarget,
        signedIn: decision.signedIn,
        leftLandingRef,
        dbFinishedSeenRef,
      });
      return unsubscribeSession;
    }
    routeDesktopGate({
      dbAnswered: decision.dbAnswered,
      dbFinished: decision.dbFinished,
      isLandingRoute: decision.isLandingRoute,
      isOnboardingRoute: decision.isOnboardingRoute,
      navigate,
      offerLanding: decision.offerLanding,
      pathname: decision.pathname,
      probeFresh: decision.probeFresh,
      probeRedirectFromRef,
      dbFinishedSeenRef,
    });
    // `decision` is a fresh object every render; its fields are the real deps.
    return unsubscribeSession;
  }, [
    decision.accountGate,
    decision.accountId,
    decision.blocked,
    decision.dbAnswered,
    decision.dbFinished,
    decision.isLandingRoute,
    decision.isOnboardingRoute,
    decision.keyNeeded,
    decision.launching,
    landing,
    leavingEntry,
    decision.onboardingCheckPending,
    decision.lastAccountId,
    decision.offerLanding,
    decision.pathname,
    decision.probeFresh,
    decision.redirectTarget,
    decision.signedIn,
    decision.undecided,
    navigate,
    queryClient,
    router,
  ]);

  return landingOnScreenRef;
}

/**
 * Signed-in visitors get the app; everyone else gets the landing (the entry) or the launch splash
 * (a deep link, until the redirect to the landing runs). While the account's first remote
 * completion check is pending, it stays so neither setup nor app content flashes.
 */
function holdsLanding(
  decision: Pick<
    GateDecision,
    'signedIn' | 'isLandingRoute' | 'keyNeeded' | 'onboardingCheckPending'
  >,
): boolean {
  return (
    !decision.signedIn ||
    (decision.isLandingRoute && decision.keyNeeded) ||
    decision.onboardingCheckPending
  );
}

/** The pages drawn outside the app shell: the landing and an invite link. */
function isEntryPath(pathname: string | undefined): boolean {
  return pathname === '/' || pathname === '/invite';
}

/**
 * What stands before the app: the landing, or the splash where there is none. Every start goes
 * through this one component, so the splash stays the same element, and its clock runs on, from
 * the first frame until the next page can be drawn.
 */
function EntryScreen({
  landing,
  launching = false,
  leaving = false,
}: {
  readonly landing: ReactNode;
  /**
   * The session is unknown, and this browser's own hint picks the face: the stylesheet shows the
   * splash to a returning reader and the landing to everyone else, from the prerendered first
   * frame (`data-returning`, set by `public/theme-boot.js`).
   */
  readonly launching?: boolean;
  /** Signed in, and the next page is on its way. */
  readonly leaving?: boolean;
}) {
  const hasLanding = landing !== undefined;
  return (
    <>
      {launching || !hasLanding ? <LaunchSplash returningOnly={hasLanding} /> : null}
      {hasLanding ? (
        <div className="contents" data-launch-landing={launching ? '' : undefined}>
          {landing}
        </div>
      ) : null}
      {leaving && hasLanding ? <LaunchSlowBar /> : null}
    </>
  );
}

export function OnboardingGate({
  children,
  fallback,
  initialCookie,
  landing,
}: OnboardingGateProps) {
  const decision = useGateDecision(landing, initialCookie);
  // The address changes before the page it names has loaded. Until that page is ready the
  // entry is still the last one that arrived, and the shell around it would be empty.
  const leavingEntry = useRouterState({
    select: (state) => isEntryPath(state.resolvedLocation?.pathname),
  });
  const signedInHere = useGateRouting(decision, landing, leavingEntry);

  if (decision.accountGate) {
    if (holdsLanding(decision)) {
      return <EntryScreen landing={landing} launching={decision.launching} />;
    }
    if (!isEntryPath(decision.pathname) && !leavingEntry) return <>{children}</>;
    // Signed in and coming from an entry: what is on screen stays until the next page can be drawn
    // whole. That is the splash at a start, and the landing for whoever just signed in on it.
    return <EntryScreen landing={signedInHere.current} leaving />;
  }

  return decision.showWelcome ? (decision.offerLanding ? landing : fallback) : children;
}
