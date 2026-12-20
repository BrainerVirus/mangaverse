// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getAppSetting, upsertAppSetting, createSqlJsHarness } from '@/data/testing';
import { countPendingOutbox, setSyncSession } from '@/data/sync-repository';

import { ONBOARDING_STORAGE_KEY } from './constants.js';
import { fetchOnboardingState } from './fetch-onboarding-state.js';
import { completeOnboarding, getDefaultOnboardingState } from './onboarding-state.js';
import { saveOnboardingState } from './save-onboarding-state.js';

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_B = '22222222-2222-4222-8222-222222222222';

describe('onboarding persistence', () => {
  it('returns defaults when nothing is stored', async () => {
    const { db } = await createSqlJsHarness();
    const state = await fetchOnboardingState(db);
    expect(state).toEqual(getDefaultOnboardingState());
  });

  it('persists validated onboarding state', async () => {
    const { db } = await createSqlJsHarness();
    const next = {
      ...getDefaultOnboardingState(),
      status: 'in_progress' as const,
      currentStep: 'reading' as const,
      completedSteps: ['welcome', 'appearance'] as const,
      startedAt: '2026-05-23T00:00:00.000Z',
    };

    const result = await saveOnboardingState(db, next);
    expect(result.ok).toBe(true);
    expect(await fetchOnboardingState(db)).toEqual(next);
    expect(await getAppSetting(db, ONBOARDING_STORAGE_KEY)).toEqual(next);
  });

  it('falls back to defaults when a stored timestamp is not ISO', async () => {
    const { db } = await createSqlJsHarness();
    await upsertAppSetting(db, ONBOARDING_STORAGE_KEY, {
      ...getDefaultOnboardingState(),
      startedAt: 'May 23, 2026',
    });

    expect(await fetchOnboardingState(db)).toEqual(getDefaultOnboardingState());
  });

  it('rejects invalid onboarding state', async () => {
    const { db } = await createSqlJsHarness();
    const result = await saveOnboardingState(db, {
      ...getDefaultOnboardingState(),
      currentStep: 'invalid' as never,
    });
    expect(result.ok).toBe(false);
  });

  it('persists account completion locally and in the synced outbox when signed in', async () => {
    const { db } = await createSqlJsHarness();
    setSyncSession(db, { accountId: ACCOUNT_A, deviceId: 'dev-a', expectedGeneration: 0 });

    const result = await saveOnboardingState(db, completeOnboarding(getDefaultOnboardingState()));
    expect(result.ok).toBe(true);
    const completed = await fetchOnboardingState(db);
    expect(completed.status).toBe('completed');
    expect(countPendingOutbox(db, ACCOUNT_A)).toBe(1);
    expect(await getAppSetting(db, `onboarding:${ACCOUNT_A}`)).toMatchObject({
      onboardingCompleted: true,
    });
  });

  it('keeps guest completion local without an outbox row, and hides it from another account', async () => {
    const { db } = await createSqlJsHarness();
    await saveOnboardingState(db, completeOnboarding(getDefaultOnboardingState()));
    expect((await fetchOnboardingState(db)).status).toBe('completed');

    // A different account signs in: the first account's device row is reset by sign-in.
    await upsertAppSetting(db, ONBOARDING_STORAGE_KEY, getDefaultOnboardingState());
    setSyncSession(db, { accountId: ACCOUNT_B, deviceId: 'dev-a', expectedGeneration: 0 });
    expect(await fetchOnboardingState(db)).toEqual(getDefaultOnboardingState());
    expect(countPendingOutbox(db, ACCOUNT_B)).toBe(0);
  });

  it('reads a pulled account completion even when the device row is unfinished', async () => {
    const { db } = await createSqlJsHarness();
    setSyncSession(db, { accountId: ACCOUNT_A, deviceId: 'dev-a', expectedGeneration: 0 });
    // Mirrors applyPulledSettingField for record_key onboarding:<account> / field onboardingCompleted.
    await upsertAppSetting(db, `onboarding:${ACCOUNT_A}`, { onboardingCompleted: true });

    const state = await fetchOnboardingState(db);
    expect(state.status).toBe('completed');
    expect(state.currentStep).toBe('ready');
    expect(state.completedSteps).toEqual([
      'welcome',
      'appearance',
      'reading',
      'languages',
      'sources',
      'ready',
    ]);
  });
});
