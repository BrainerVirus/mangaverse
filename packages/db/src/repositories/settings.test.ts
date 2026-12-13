import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDefaultReaderSettings } from '@app/shared';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import { readerPreferences } from '../schema.js';
import {
  changeReaderSettings,
  deleteAppSetting,
  getAppSetting,
  getProviderSettingsRecord,
  getReaderSettings,
  getTitleReaderSettings,
  getTitleReaderSettingsLayers,
  resetTitleReaderSettings,
  upsertAppSetting,
  upsertProviderSettingsRecord,
  upsertReaderSettings,
  upsertTitleReaderSettings,
} from './settings.js';
import { setSyncSession } from '../sync/local-state.js';

const now = new Date().toISOString();

describe('reader settings rows', () => {
  it('Given a global row saved before #224, When reading it, Then its values stay and the row is not rewritten', async () => {
    const { db } = await createSqlJsHarness();
    const legacy = {
      ...getDefaultReaderSettings(),
      readingMode: 'ltr',
      pageLayout: 'single',
      fitMode: 'width',
      pageTransition: 'fade',
      preloadAhead: 2,
      verticalGapPx: 2000,
      brightness: 0.5,
      rememberPerTitleOverrides: false,
    } as Record<string, unknown>;
    delete legacy.preloadBehind;
    await db
      .insert(readerPreferences)
      .values({ id: 'global', settingsJson: legacy, updatedAt: now });

    const settings = await getReaderSettings(db);

    expect(settings).toMatchObject({
      readingMode: 'ltr',
      pageLayout: 'single',
      fitMode: 'width',
      pageTransition: 'fade',
      preloadAhead: 2,
      preloadBehind: 1,
      verticalGapPx: 64,
    });
    const row = db.select().from(readerPreferences).where(eq(readerPreferences.id, 'global')).get();
    expect(row?.settingsJson).toEqual(legacy);
  });

  it('Given a title row written while the remember flag was off, When reading the title, Then it applies', async () => {
    const { db } = await createSqlJsHarness();
    await db.insert(readerPreferences).values([
      {
        id: 'global',
        settingsJson: { ...getDefaultReaderSettings(), rememberPerTitleOverrides: false },
        updatedAt: now,
      },
      { id: 'title:manga-1', settingsJson: { readingMode: 'rtl' }, updatedAt: now },
    ]);

    expect((await getTitleReaderSettings(db, 'manga-1')).readingMode).toBe('rtl');
    expect(await getTitleReaderSettingsLayers(db, 'manga-1')).toMatchObject({
      global: { readingMode: 'auto' },
      overrides: { readingMode: 'rtl' },
      settings: { readingMode: 'rtl' },
    });
  });

  it('Given a title choice equal to the global mode, When saved, Then it stays an explicit title choice', async () => {
    const { db } = await createSqlJsHarness();
    await upsertReaderSettings(db, { ...getDefaultReaderSettings(), readingMode: 'ltr' });

    const result = await upsertTitleReaderSettings(db, 'manga-1', {
      readingMode: 'ltr',
      verticalGapPx: 0,
    });

    expect(result.ok).toBe(true);
    expect((await getTitleReaderSettingsLayers(db, 'manga-1')).overrides).toEqual({
      readingMode: 'ltr',
    });
  });

  it('Given an out-of-range title value, When saved, Then the write is rejected', async () => {
    const { db } = await createSqlJsHarness();

    const result = await upsertTitleReaderSettings(db, 'manga-1', { verticalGapPx: 500 });

    expect(result.ok).toBe(false);
    expect((await getTitleReaderSettingsLayers(db, 'manga-1')).overrides).toEqual({});
  });

  it('Given a title row, When reset, Then the title reads the global settings again', async () => {
    const { db } = await createSqlJsHarness();
    await upsertTitleReaderSettings(db, 'manga-1', { readingMode: 'vertical' });

    await resetTitleReaderSettings(db, 'manga-1');

    expect(await getTitleReaderSettingsLayers(db, 'manga-1')).toMatchObject({
      overrides: {},
      settings: { readingMode: 'auto' },
    });
  });
});

describe('changeReaderSettings guards', () => {
  it('rejects a spread offset at global scope but allows it per title', async () => {
    const { db } = await createSqlJsHarness();
    const rejected = await changeReaderSettings(db, {
      scope: 'global',
      patch: { spreadOffset: 1 },
    });
    expect(rejected.ok).toBe(false);
    if (rejected.ok) return;
    expect(rejected.error.code).toBe('reader.settings.invalid');
    expect((await getReaderSettings(db)).spreadOffset).toBe(0);

    const accepted = await changeReaderSettings(db, {
      scope: 'title',
      mangaId: 'manga-1',
      patch: { spreadOffset: 1 },
    });
    expect(accepted.ok).toBe(true);
    expect((await getTitleReaderSettings(db, 'manga-1')).spreadOffset).toBe(1);
  });

  it('rejects an invalid global patch without touching the stored row', async () => {
    const { db } = await createSqlJsHarness();
    await upsertReaderSettings(db, { ...getDefaultReaderSettings(), fitMode: 'width' });

    const rejected = await changeReaderSettings(db, {
      scope: 'global',
      patch: { verticalGapPx: 500 },
    });
    expect(rejected.ok).toBe(false);
    expect((await getReaderSettings(db)).fitMode).toBe('width');
  });

  it('a null patch deletes the title row', async () => {
    const { db } = await createSqlJsHarness();
    await changeReaderSettings(db, {
      scope: 'title',
      mangaId: 'manga-1',
      patch: { readingMode: 'rtl' },
    });
    expect((await getTitleReaderSettings(db, 'manga-1')).readingMode).toBe('rtl');

    await changeReaderSettings(db, { scope: 'title', mangaId: 'manga-1', patch: null });
    expect((await getTitleReaderSettingsLayers(db, 'manga-1')).overrides).toEqual({});
  });
});

describe('provider settings records', () => {
  it('round-trips label and settings, and reads a missing provider as undefined', async () => {
    const { db } = await createSqlJsHarness();
    expect(await getProviderSettingsRecord(db, 'mangadex')).toBeUndefined();

    await upsertProviderSettingsRecord(db, {
      providerId: 'mangadex',
      label: 'MangaDex',
      settings: { language: 'en', nsfw: true },
    });
    expect(await getProviderSettingsRecord(db, 'mangadex')).toEqual({
      label: 'MangaDex',
      settings: { language: 'en', nsfw: true },
    });

    await upsertProviderSettingsRecord(db, {
      providerId: 'other',
      settings: { token: 'abc' },
    });
    expect(await getProviderSettingsRecord(db, 'other')).toEqual({
      settings: { token: 'abc' },
    });
  });

  it('never enqueues provider settings for sync: every key is device-only today', async () => {
    const harness = await createSqlJsHarness();
    setSyncSession(harness.db, {
      accountId: '11111111-1111-4111-8111-111111111111',
      deviceId: 'dev-a',
      expectedGeneration: 0,
    });
    await upsertProviderSettingsRecord(harness.db, {
      providerId: 'mangadex',
      settings: { token: 'secret', language: 'en' },
    });
    await upsertProviderSettingsRecord(harness.db, {
      providerId: 'mangadex',
      settings: { token: 'rotated', language: 'fr' },
    });
    const rows =
      harness.raw.exec("SELECT COUNT(*) FROM sync_outbox WHERE collection = 'provider_settings'")[0]
        ?.values[0]?.[0] ?? 0;
    expect(Number(rows)).toBe(0);
    expect(await getProviderSettingsRecord(harness.db, 'mangadex')).toEqual({
      settings: { token: 'rotated', language: 'fr' },
    });
  });
});

describe('single app setting keys', () => {
  it('reads, writes and deletes one key without touching its neighbours', async () => {
    const { db } = await createSqlJsHarness();
    expect(await getAppSetting(db, 'onboarding')).toBeUndefined();

    await upsertAppSetting(db, 'onboarding', { completed: true });
    await upsertAppSetting(db, 'other-key', 42);
    expect(await getAppSetting(db, 'onboarding')).toEqual({ completed: true });

    await deleteAppSetting(db, 'onboarding');
    expect(await getAppSetting(db, 'onboarding')).toBeUndefined();
    expect(await getAppSetting(db, 'other-key')).toBe(42);
  });
});
