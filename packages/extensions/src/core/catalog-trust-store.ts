/**
 * Device-local catalog trust records (proposal §S13/§4).
 *
 * Stored in `app_settings` under a dedicated unmarked key: the shared sync
 * policy classifies unmarked keys as device-only, so trust decisions, revision
 * floors, revoked fingerprints and custom keys never leave the device. The
 * stored value stays public data only (keys, signatures, revisions); no
 * private key material is ever written here.
 */
import type { AppDrizzleDb } from '@app/db';
import { getAppSetting, upsertAppSetting } from '@app/db';
import type { AppResult } from '@app/shared';
import { createAppError, err, ok } from '@app/shared';

import { OFFICIAL_CATALOG_TRUST_ROOT } from './catalog-trust.js';
import {
  emptyCatalogTrustState,
  validateCatalogTrustState,
  type CatalogTrustRoot,
  type CatalogTrustState,
  type CatalogVerificationOptions,
} from './registry-signatures.js';

export const CATALOG_TRUST_STATE_SETTING_KEY = 'extensions.catalog.trust-state' as const;

export interface CatalogTrustContext {
  readonly db?: AppDrizzleDb;
  readonly trustRoot?: CatalogTrustRoot;
  readonly now?: () => number;
  readonly subtle?: SubtleCrypto | null;
}

function trustStoreError(code: string, message: string, cause?: unknown) {
  return createAppError({
    code,
    message,
    ...(cause !== undefined ? { cause } : {}),
  });
}

/** Reads the device-local trust state; absent means the empty initial state. */
export function loadCatalogTrustState(db: AppDrizzleDb): Promise<AppResult<CatalogTrustState>> {
  return getAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY).then(
    (stored): AppResult<CatalogTrustState> => {
      if (stored === undefined || stored === null) return ok(emptyCatalogTrustState());
      return validateCatalogTrustState(stored);
    },
    (cause): AppResult<CatalogTrustState> =>
      err(
        trustStoreError(
          'extensions.catalog.trust_store_failed',
          'Could not read the device catalog trust state.',
          cause,
        ),
      ),
  );
}

/** Persists the next monotonic trust state. */
export function saveCatalogTrustState(
  db: AppDrizzleDb,
  state: CatalogTrustState,
): Promise<AppResult<void>> {
  const validated = validateCatalogTrustState(state);
  if (!validated.ok) return Promise.resolve(validated);
  return upsertAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY, validated.value).then(
    (): AppResult<void> => ok(undefined),
    (cause): AppResult<void> =>
      err(
        trustStoreError(
          'extensions.catalog.trust_store_failed',
          'Could not save the device catalog trust state.',
          cause,
        ),
      ),
  );
}

/** Loads device trust state when a database is supplied, else the empty state. */
export function loadTrustStateFor(ctx: CatalogTrustContext): Promise<AppResult<CatalogTrustState>> {
  if (ctx.db === undefined) return Promise.resolve(ok(emptyCatalogTrustState()));
  return loadCatalogTrustState(ctx.db);
}

/** Persists the next trust state when a database is supplied. */
export function saveTrustStateFor(
  ctx: CatalogTrustContext,
  state: CatalogTrustState,
): Promise<AppResult<void>> {
  if (ctx.db === undefined) return Promise.resolve(ok(undefined));
  return saveCatalogTrustState(ctx.db, state);
}

export function verificationOptionsFor(
  ctx: CatalogTrustContext,
  trustState: CatalogTrustState,
): CatalogVerificationOptions {
  return {
    trustRoot: ctx.trustRoot ?? OFFICIAL_CATALOG_TRUST_ROOT,
    trustState,
    nowMs: (ctx.now ?? Date.now)(),
    ...(ctx.subtle !== undefined ? { subtle: ctx.subtle } : {}),
  };
}
