import { hostOf } from './byte-fetch-scheduler.js';

/**
 * Brings failed covers back once their image host works again, without every failed cover asking
 * for itself. Per host, a few of the waiting covers are tried again on a schedule that thins out;
 * the first one that loads shows the host is back, and only then do the others follow, through
 * the shared byte-fetch pacing. Coming back online or back to the app tries again at once.
 */

/**
 * Pause before each check of a host; the last one repeats while the host stays down. The first is
 * short: most failures are one dropped request, and the cover should be back before it is missed.
 */
const CHECK_DELAYS_MS = [
  2_000, 8_000, 20_000, 30_000, 30_000, 30_000, 30_000, 60_000, 120_000, 300_000,
] as const;

/** Never check a host more often than this, however often the user leaves and returns. */
const MIN_CHECK_GAP_MS = 10_000;

/** More than one, so a cover that is gone for good does not hide a host that is back. */
const COVERS_PER_CHECK = 3;

export interface CoverRetryResult {
  /** The cover loaded, or the host sent an image this device cannot show. */
  readonly answered: boolean;
  /** Stop retrying this cover without treating the host as recovered (e.g. device storage full). */
  readonly giveUp?: boolean | undefined;
  /** The host's own retry horizon, when it refused for a rate limit. */
  readonly retryAfterMs?: number | undefined;
}

/** Tries the cover again. It must not reject. */
export type CoverRetry = () => Promise<CoverRetryResult>;

interface HostRecovery {
  /** Least recently tried first. */
  readonly waiting: Set<CoverRetry>;
  failedChecks: number;
  lastCheckAt: number;
  /** The host asked not to be called before this time. */
  notBefore: number;
  checking: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  dueAt: number;
}

const hosts = new Map<string, HostRecovery>();

function isHidden(): boolean {
  return globalThis.document?.visibilityState === 'hidden';
}

function clearTimer(host: HostRecovery): void {
  clearTimeout(host.timer);
  host.timer = undefined;
}

function checkAt(name: string, host: HostRecovery, at: number): void {
  if (host.checking) return;
  const dueAt = Math.max(at, host.notBefore);
  if (host.timer !== undefined && host.dueAt === dueAt) return;
  clearTimer(host);
  host.dueAt = dueAt;
  host.timer = setTimeout(
    () => {
      host.timer = undefined;
      // Nobody is looking: the return to the app checks instead.
      if (!isHidden()) void check(name, host);
    },
    Math.max(0, dueAt - Date.now()),
  );
}

function forgetWhenEmpty(name: string, host: HostRecovery): boolean {
  if (host.waiting.size > 0 || host.checking) return false;
  clearTimer(host);
  if (hosts.get(name) === host) hosts.delete(name);
  if (hosts.size === 0) stopListening();
  return true;
}

async function check(name: string, host: HostRecovery): Promise<void> {
  if (host.checking) return;
  clearTimer(host);
  host.checking = true;
  host.lastCheckAt = Date.now();

  const attempt = async (retry: CoverRetry): Promise<boolean> => {
    // The cover may have left the screen since the check began.
    if (!host.waiting.delete(retry)) return false;
    host.waiting.add(retry);
    const { answered, giveUp, retryAfterMs } = await Promise.resolve()
      .then(() => retry())
      .catch((): CoverRetryResult => ({ answered: false }));
    if (answered || giveUp === true) host.waiting.delete(retry);
    if (retryAfterMs !== undefined) {
      host.notBefore = Math.max(host.notBefore, Date.now() + retryAfterMs);
    }
    return answered;
  };

  const first = new Set([...host.waiting].slice(0, COVERS_PER_CHECK));
  const answers = await Promise.all([...first].map(attempt));
  if (answers.includes(true)) {
    host.failedChecks = 0;
    await Promise.all([...host.waiting].filter((retry) => !first.has(retry)).map(attempt));
  }

  host.checking = false;
  if (forgetWhenEmpty(name, host)) return;
  if (!answers.includes(true)) host.failedChecks += 1;
  const delay = CHECK_DELAYS_MS[Math.min(host.failedChecks, CHECK_DELAYS_MS.length - 1)]!;
  checkAt(name, host, Date.now() + delay);
}

/** Back online, or back in the app: check now, at most once per gap. */
function checkSoon(): void {
  if (isHidden()) return;
  for (const [name, host] of hosts) {
    host.failedChecks = 0;
    checkAt(name, host, Math.max(Date.now(), host.lastCheckAt + MIN_CHECK_GAP_MS));
  }
}

function listen(): void {
  globalThis.window?.addEventListener('online', checkSoon);
  globalThis.window?.addEventListener('focus', checkSoon);
  globalThis.document?.addEventListener('visibilitychange', checkSoon);
}

function stopListening(): void {
  globalThis.window?.removeEventListener('online', checkSoon);
  globalThis.window?.removeEventListener('focus', checkSoon);
  globalThis.document?.removeEventListener('visibilitychange', checkSoon);
}

/**
 * Registers a cover whose load just failed. `retry` runs until it answers or the returned
 * function is called.
 */
export function waitForCoverRecovery(input: {
  readonly remoteUrl: string;
  readonly retryAfterMs: number | undefined;
  readonly retry: CoverRetry;
}): () => void {
  const name = hostOf(input.remoteUrl);
  const now = Date.now();
  if (hosts.size === 0) listen();
  let host = hosts.get(name);
  if (host === undefined) {
    host = {
      waiting: new Set(),
      failedChecks: 0,
      lastCheckAt: now,
      notBefore: 0,
      checking: false,
      timer: undefined,
      dueAt: 0,
    };
    hosts.set(name, host);
  }
  const joined = host;
  joined.waiting.add(input.retry);
  if (input.retryAfterMs !== undefined) {
    joined.notBefore = Math.max(joined.notBefore, now + input.retryAfterMs);
  }
  // One dropped request comes back fast. While checks of this host fail, one more failure is the
  // same outage: it may bring the next check forward, but never makes them follow each other faster.
  const soonest = now + (joined.failedChecks === 0 ? CHECK_DELAYS_MS[0] : MIN_CHECK_GAP_MS);
  checkAt(name, joined, joined.timer === undefined ? soonest : Math.min(joined.dueAt, soonest));

  return () => {
    joined.waiting.delete(input.retry);
    forgetWhenEmpty(name, joined);
  };
}
