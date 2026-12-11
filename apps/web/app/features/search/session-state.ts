/**
 * The signed-out and session-expired states Discover and Search show instead of
 * provider error cards (decision 78e75e0d).
 *
 * The web gateway only reaches a provider for an account. When the session is
 * gone, the provider call can only refuse, so a network error there tells the
 * reader nothing they can act on. The session slice emits a typed code for this
 * (`gateway.session-expired` after one forced refresh retry, `gateway.signed-out`
 * for a read with no session), carried on the failure's cause chain because the
 * provider call rewraps it. Those codes are the branch point; this module is the
 * one place that reads them.
 */

/** Why provider content cannot load for this account. */
export type ProviderSessionFailure = 'signed-out' | 'expired';

/** A cause chain is short; five is the depth `classifyAppError` already walks. */
const MAX_CAUSE_DEPTH = 6;

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function codeFailure(code: string): ProviderSessionFailure | undefined {
  const normalized = code.toLowerCase();
  if (normalized === 'session-expired' || normalized.endsWith('.session-expired')) {
    return 'expired';
  }
  if (normalized === 'signed-out' || normalized.endsWith('.signed-out')) return 'signed-out';
  return undefined;
}

/**
 * Reads the typed session outcome out of a provider failure, walking the cause
 * chain the provider call builds. Accepts the code, a typed `kind`, or a typed
 * `details.reason` so the exact carrier can align at fan-in without changing
 * this surface.
 */
export function classifySessionFailure(error: unknown): ProviderSessionFailure | undefined {
  let current: unknown = error;
  for (
    let depth = 0;
    depth < MAX_CAUSE_DEPTH && current !== undefined && current !== null;
    depth += 1
  ) {
    if (typeof current !== 'object') break;

    const code = field(current, 'code');
    if (typeof code === 'string') {
      const fromCode = codeFailure(code);
      if (fromCode !== undefined) return fromCode;
    }

    const kind = field(current, 'kind');
    if (kind === 'session-expired') return 'expired';
    if (kind === 'signed-out') return 'signed-out';

    const details = field(current, 'details');
    if (typeof details === 'object' && details !== null) {
      const reason = field(details, 'reason');
      if (reason === 'session-expired') return 'expired';
      if (reason === 'signed-out') return 'signed-out';
      if (field(details, 'sessionExpired') === true) return 'expired';
    }

    current = field(current, 'cause');
  }
  return undefined;
}

export function isSessionExpiredError(error: unknown): boolean {
  return classifySessionFailure(error) === 'expired';
}

export interface SessionPromptInput {
  /** The stored account state; `undefined` until the local overview has read. */
  readonly signedIn: boolean | undefined;
  /** The typed outcome found on a failure, when there was one. */
  readonly failure: ProviderSessionFailure | undefined;
}

/**
 * The prompt a surface shows. A typed failure wins: the gateway answered for
 * this account, so its copy is the true state (decision 78e75e0d). A resolved
 * signed-out account is the prompt on its own: a web build that reaches
 * providers only through the gateway cannot proxy a call without a session, so
 * the pages hold every provider read until this answer and never let a refusal
 * be the first signal (discover-pending-gate). A signed-in account with a
 * healthy session keeps the ordinary error row.
 */
export function resolveSessionPrompt(
  input: SessionPromptInput,
): ProviderSessionFailure | undefined {
  if (input.failure !== undefined) return input.failure;
  if (input.signedIn === false) return 'signed-out';
  return undefined;
}
