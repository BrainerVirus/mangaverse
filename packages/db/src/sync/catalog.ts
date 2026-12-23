/**
 * Asks the account's server for the signed source catalogue (#788, docs/source-catalog.md).
 * It runs where the token lives and returns the envelope as untrusted text: the caller
 * verifies and stores it (`refreshSourceCatalog` in `@app/extensions`).
 */
import type { ReleaseChannel } from '@app/shared';
import { z } from 'zod';
import type { AppDrizzleDb } from '../adapter.js';
import { readAuthSession } from './account.js';
import { TOKEN_REFRESH_MARGIN_MS } from './auth.js';
import {
  authConfig,
  effectiveConfig,
  readGatewaySession,
  type SyncServiceConfig,
} from './gateway-access.js';
import { callSyncRpc } from './session-access.js';

/**
 * For the token refresh and the request together. Below the 30 s after which a window
 * gives up on its data host.
 */
const CATALOG_TIMEOUT_MS = 20_000;

const TIMED_OUT = { kind: 'unavailable', message: 'The account service took too long.' } as const;

function whenAborted(signal: AbortSignal): Promise<typeof TIMED_OUT> {
  return new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve(TIMED_OUT), { once: true });
  });
}

const revision = z.number().int().min(1);
/** What `sync.get_catalog` answers. */
const catalogReply = z.discriminatedUnion('status', [
  z.object({ status: z.literal('current'), revision, envelope: z.string() }),
  z.object({ status: z.literal('unchanged'), revision }),
  z.object({ status: z.literal('empty') }),
]);

export interface SourceCatalogRequest {
  readonly channel: ReleaseChannel;
  /** The revision this device holds, so the server can answer `unchanged`. */
  readonly knownRevision?: number | undefined;
  /**
   * Whether an old session token may be refreshed for this request. Only for one the
   * reader asked for: a background request leaves refreshing to the sync pass, because
   * each refresh replaces the session that other tabs and the gateway are using.
   */
  readonly refreshToken?: boolean | undefined;
}

export type SourceCatalogAnswer =
  | { readonly kind: 'current'; readonly revision: number; readonly envelope: string }
  /** The known revision is still the newest. */
  | { readonly kind: 'unchanged'; readonly revision: number }
  /** Nothing is published on this channel. */
  | { readonly kind: 'empty' }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * Never signs the device out, even when the server says the session ended: this runs in
 * the background, and the next sync pass owns that decision and announces it.
 */
export async function fetchSourceCatalog(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  request: SourceCatalogRequest,
  now = Date.now(),
): Promise<SourceCatalogAnswer> {
  const service = effectiveConfig(config);
  const expiresAt = readAuthSession(db)?.expiresAt;
  if (
    request.refreshToken !== true &&
    expiresAt !== undefined &&
    expiresAt - (service?.now ?? Date.now)() <= TOKEN_REFRESH_MARGIN_MS
  ) {
    return { kind: 'failed', message: 'The session token is due for a refresh.' };
  }
  const deadline = AbortSignal.timeout(CATALOG_TIMEOUT_MS);
  // A refresh that is too slow goes on and saves its new session; only this answer gives up.
  const access = await Promise.race([
    readGatewaySession(db, config, now),
    whenAborted(deadline),
  ]);
  if (access.kind === 'signed-out' || access.kind === 'session-expired') {
    return { kind: 'signed-out' };
  }
  if (service === null || access.kind === 'unavailable') {
    return { kind: 'failed', message: 'The account service is not available.' };
  }
  const result = await callSyncRpc<unknown>(
    authConfig(service),
    access.accessToken,
    'get_catalog',
    { p_channel: request.channel, p_known_revision: request.knownRevision ?? null },
    deadline,
  );
  if (!result.ok) {
    return result.code === 'session-expired'
      ? { kind: 'signed-out' }
      : { kind: 'failed', message: result.message };
  }
  const reply = catalogReply.safeParse(result.value);
  if (!reply.success) {
    return { kind: 'failed', message: 'The account service returned an unexpected catalogue.' };
  }
  const { status, ...rest } = reply.data;
  return { kind: status, ...rest } as SourceCatalogAnswer;
}
