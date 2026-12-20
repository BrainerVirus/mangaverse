import { describe, expect, it } from 'vitest';
import { encodeHlc, type SyncSettingFieldRow } from '@app/shared';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import { appSettings, syncOutbox } from '../schema.js';
import { getAppSetting, markOnboardingCompleted } from '../repositories/settings.js';
import { applyPulledSettingField } from './apply.js';
import { clearSyncSession, setSyncSession } from './local-state.js';
import {
  accountOnboardingKey,
  clearLocalOnboardingRow,
  ensureAccountOnboardingTransferred,
  readAccountOnboardingCompleted,
  readLocalOnboardingFinished,
} from './onboarding.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const NOW = 2_000_000;

function session(accountId = ACCOUNT) {
  return { accountId, deviceId: 'dev-a', expectedGeneration: 0 };
}

describe('account onboarding completion', () => {
  it('writes the per-account flag and enqueues one shareable field', async () => {
    const { db } = await createSqlJsHarness();
    setSyncSession(db, session(), NOW);

    await markOnboardingCompleted(db, NOW);

    expect(await getAppSetting(db, accountOnboardingKey(ACCOUNT))).toEqual({
      onboardingCompleted: true,
    });
    const rows = db.select().from(syncOutbox).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      accountId: ACCOUNT,
      collection: 'app_settings',
      recordKey: accountOnboardingKey(ACCOUNT),
      field: 'onboardingCompleted',
      op: 'upsert',
      payloadJson: { value: true },
    });
  });

  it('does nothing for a signed-out guest (no account record, no outbox)', async () => {
    const { db } = await createSqlJsHarness();
    await markOnboardingCompleted(db, NOW);
    expect(db.select().from(appSettings).all()).toEqual([]);
    expect(db.select().from(syncOutbox).all()).toEqual([]);
  });

  it('transfers a guest completion to the first signed-in account once', async () => {
    const { db } = await createSqlJsHarness();
    db.insert(appSettings)
      .values({
        key: 'onboarding',
        valueJson: { status: 'completed', currentStep: 'ready', completedSteps: ['welcome'] },
      })
      .run();
    setSyncSession(db, session(), NOW);

    expect(readLocalOnboardingFinished(db)).toBe(true);
    expect(ensureAccountOnboardingTransferred(db, NOW)).toBe(true);
    expect(readAccountOnboardingCompleted(db, ACCOUNT)).toBe(true);
    expect(db.select().from(syncOutbox).all()).toHaveLength(1);

    // Already transferred: a second pass must not create another outbox edit.
    expect(ensureAccountOnboardingTransferred(db, NOW + 1)).toBe(false);
    expect(db.select().from(syncOutbox).all()).toHaveLength(1);
  });

  it('does not transfer an unfinished guest or leak into another account', async () => {
    const { db } = await createSqlJsHarness();
    db.insert(appSettings)
      .values({
        key: 'onboarding',
        valueJson: { status: 'in_progress', currentStep: 'reading', completedSteps: ['welcome'] },
      })
      .run();
    setSyncSession(db, session(OTHER), NOW);

    expect(readLocalOnboardingFinished(db)).toBe(false);
    expect(ensureAccountOnboardingTransferred(db, NOW)).toBe(false);
    expect(readAccountOnboardingCompleted(db, OTHER)).toBe(false);
    expect(db.select().from(syncOutbox).all()).toEqual([]);

    // Account A's completion does not answer for B.
    setSyncSession(db, session(ACCOUNT), NOW);
    await markOnboardingCompleted(db, NOW);
    setSyncSession(db, session(OTHER), NOW);
    expect(readAccountOnboardingCompleted(db, OTHER)).toBe(false);
    expect(readAccountOnboardingCompleted(db, ACCOUNT)).toBe(true);
  });

  it('pulls the account field into its record and treats a tombstone as not completed', async () => {
    const { db } = await createSqlJsHarness();
    const active = session();
    setSyncSession(db, active, NOW);
    const field = (value: unknown, ms: number): SyncSettingFieldRow =>
      ({
        collection: 'app_settings',
        record_key: accountOnboardingKey(ACCOUNT),
        field: 'onboardingCompleted',
        hlc: encodeHlc(ms, 0),
        device_id: 'dev-remote',
        value,
        updated_at: new Date(ms).toISOString(),
        server_seq: 1,
      }) as SyncSettingFieldRow;

    applyPulledSettingField(db, active, field(true, 1_000_000), NOW);
    expect(readAccountOnboardingCompleted(db, ACCOUNT)).toBe(true);

    applyPulledSettingField(db, active, field(null, 1_100_000), NOW);
    expect(readAccountOnboardingCompleted(db, ACCOUNT)).toBe(false);
  });

  it('clears the shared device row without touching account records', async () => {
    const { db } = await createSqlJsHarness();
    setSyncSession(db, session(ACCOUNT), NOW);
    await markOnboardingCompleted(db, NOW);
    db.insert(appSettings)
      .values({
        key: 'onboarding',
        valueJson: { status: 'completed', currentStep: 'ready', completedSteps: [] },
      })
      .run();

    clearLocalOnboardingRow(db);

    expect(readLocalOnboardingFinished(db)).toBe(false);
    expect(readAccountOnboardingCompleted(db, ACCOUNT)).toBe(true);
    clearSyncSession(db);
  });
});
