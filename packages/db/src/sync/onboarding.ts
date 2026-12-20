import { eq } from 'drizzle-orm';
import type { AppDrizzleDb } from '../adapter.js';
import { appSettings } from '../schema.js';
import { withTransaction } from '../transactions.js';
import { enqueueAppSettingRecordField, getSyncSession } from './local-state.js';

/**
 * Per-account onboarding completion (#onboarding-persistence).
 *
 * The local `onboarding` row is the device/guest wizard state. A signed-in account's
 * completion lives in its own `app_settings` record keyed by account, and syncs as one
 * shareable app setting field. Keying by account keeps a shared device from handing one
 * account's completion to another, while the same account id on another device resolves
 * the same remote record and skips onboarding.
 */
export const ONBOARDING_SETTINGS_KEY = 'onboarding' as const;
export const ONBOARDING_COMPLETED_FIELD = 'onboardingCompleted' as const;

export function accountOnboardingKey(accountId: string): string {
  return `${ONBOARDING_SETTINGS_KEY}:${accountId}`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readSettingRow(db: AppDrizzleDb, key: string): unknown {
  return db
    .select({ value: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .get()?.value;
}

/** The signed-out/device profile's local onboarding row is completed or skipped. */
export function readLocalOnboardingFinished(db: AppDrizzleDb): boolean {
  const raw = readSettingRow(db, ONBOARDING_SETTINGS_KEY);
  if (!isPlainRecord(raw)) return false;
  return raw['status'] === 'completed' || raw['status'] === 'skipped';
}

/** Whether this account's synced completion flag is stored locally. */
export function readAccountOnboardingCompleted(db: AppDrizzleDb, accountId: string): boolean {
  const raw = readSettingRow(db, accountOnboardingKey(accountId));
  return isPlainRecord(raw) && raw[ONBOARDING_COMPLETED_FIELD] === true;
}

/**
 * Sets the account's local completion flag and enqueues the shareable field in the same
 * transaction. `enqueue` is false only for a local cache repair that must not compete
 * with the server's value.
 */
export function writeAccountOnboardingCompleted(
  db: AppDrizzleDb,
  accountId: string,
  now = Date.now(),
  enqueue = true,
): void {
  const key = accountOnboardingKey(accountId);
  const updatedAt = new Date(now).toISOString();
  withTransaction(db, (tx) => {
    const existing = tx
      .select({ valueJson: appSettings.valueJson })
      .from(appSettings)
      .where(eq(appSettings.key, key))
      .get();
    const base = isPlainRecord(existing?.valueJson) ? existing.valueJson : {};
    const next = { ...base, [ONBOARDING_COMPLETED_FIELD]: true };
    tx.insert(appSettings)
      .values({ key, valueJson: next, updatedAt })
      .onConflictDoUpdate({ target: appSettings.key, set: { valueJson: next, updatedAt } })
      .run();
    if (enqueue) enqueueAppSettingRecordField(tx, key, ONBOARDING_COMPLETED_FIELD, true, now);
  });
}

/**
 * Transfers a guest (or pre-existing local) completion to the signed-in account once:
 * when the device profile finished onboarding and the account has no completion flag yet,
 * record it locally and enqueue it so the next sync pass uploads it. A returning account
 * that already has the flag is untouched, and an unfinished guest never marks an account.
 */
export function ensureAccountOnboardingTransferred(db: AppDrizzleDb, now = Date.now()): boolean {
  const session = getSyncSession(db);
  if (session === undefined) return false;
  if (!readLocalOnboardingFinished(db)) return false;
  if (readAccountOnboardingCompleted(db, session.accountId)) return false;
  writeAccountOnboardingCompleted(db, session.accountId, now, true);
  return true;
}

/** Drops the shared device/guest onboarding row when a different account signs in. */
export function clearLocalOnboardingRow(db: AppDrizzleDb): void {
  db.delete(appSettings).where(eq(appSettings.key, ONBOARDING_SETTINGS_KEY)).run();
}
