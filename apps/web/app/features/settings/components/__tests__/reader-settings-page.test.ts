// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getReaderSettings } from '@/data/settings-repository';
import { createSqlJsHarness, upsertReaderSettings } from '@/data/testing';
import {
  getDefaultReaderSettings,
  PREFETCH_BUDGET_DEFAULT_BYTES,
  PREFETCH_BUDGET_MAX_BYTES,
  validateReaderSettings,
} from '@app/shared';

describe('Reader prefetch budget storage', () => {
  it('Given a legacy settings object, Then validation supplies the default budget', () => {
    const legacy: Record<string, unknown> = { ...getDefaultReaderSettings() };
    delete legacy['prefetchBudgetBytes'];

    const result = validateReaderSettings(legacy);
    expect(result.ok ? result.value.prefetchBudgetBytes : undefined).toBe(
      PREFETCH_BUDGET_DEFAULT_BYTES,
    );
  });

  it('Given invalid budgets, Then strict validation rejects them', () => {
    const base = getDefaultReaderSettings();
    expect(validateReaderSettings({ ...base, prefetchBudgetBytes: 0 }).ok).toBe(true);
    expect(validateReaderSettings({ ...base, prefetchBudgetBytes: -1 }).ok).toBe(false);
    expect(
      validateReaderSettings({ ...base, prefetchBudgetBytes: PREFETCH_BUDGET_MAX_BYTES + 1 }).ok,
    ).toBe(false);
    expect(validateReaderSettings({ ...base, prefetchBudgetBytes: 1.5 }).ok).toBe(false);
  });

  it('Given a non-preset prefetch budget, Then saving and reloading keeps it', async () => {
    const { db } = await createSqlJsHarness();
    const settings = { ...getDefaultReaderSettings(), prefetchBudgetBytes: 300 * 1024 * 1024 };

    await upsertReaderSettings(db, settings);

    expect(await getReaderSettings(db)).toEqual(settings);
  });
});
