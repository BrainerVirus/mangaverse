import { eq } from 'drizzle-orm';
import type { AppResult } from '@app/shared';
import {
  createAppError,
  err,
  ok,
  APP_SETTINGS_STORAGE_KEY,
  getDefaultAppSettings,
  onlyContentLanguages,
  normalizeTitleReaderOverrides,
  sanitizeReaderSettings,
  sanitizeReaderSettingsOverride,
  storedAppSettingsValue,
  validateAppSettings,
  validateReaderSettings,
  type AppSettings,
  type ReaderSettings,
  type ReaderSettingsOverride,
  type ThemeSettings,
  isThemeAppearancePreference,
  normalizeStatusAnimation,
  normalizeStatusStyle,
  normalizeThemePetPreference,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { appSettings, providerSettings, readerPreferences, themePreferences } from '../schema.js';
import { withTransaction } from '../transactions.js';
import {
  enqueueAppSettingField,
  enqueueProviderSettingField,
  enqueueRecordDelete,
  enqueueRecordUpsert,
  getSyncSession,
} from '../sync/local-state.js';
import {
  readAccountOnboardingCompleted,
  writeAccountOnboardingCompleted,
} from '../sync/onboarding.js';
import {
  changedShareableAppSettingFields,
  changedShareableProviderSettingFields,
  readerPreferencePayload,
  themePreferencePayload,
} from '../sync/payloads.js';

const GLOBAL_READER_ID = 'global' as const;
const GLOBAL_THEME_ID = 'global' as const;

export type ChangeReaderSettingsInput = (
  | { readonly scope: 'global' }
  | { readonly scope: 'title'; readonly mangaId: string }
) & {
  /** Only the edited fields; null resets this scope. */
  readonly patch: ReaderSettingsOverride | null;
};

export interface TitleReaderSettingsLayers {
  readonly global: ReaderSettings;
  /** The title's own choices: only these beat the global row. */
  readonly overrides: ReaderSettingsOverride;
  /** The global row with the title's choices applied. */
  readonly settings: ReaderSettings;
}

/** Title rows always apply: the in-reader scope choice decides what they hold. */
export async function getTitleReaderSettingsLayers(
  db: AppDrizzleDb,
  mangaId: string,
): Promise<TitleReaderSettingsLayers> {
  const global = readGlobalReaderSettings(db);
  const overrides = readTitleReaderOverrides(db, mangaId);
  return { global, overrides, settings: sanitizeReaderSettings({ ...global, ...overrides }) };
}

function readReaderRow(db: AppDrizzleDb, id: string): unknown {
  return db.select().from(readerPreferences).where(eq(readerPreferences.id, id)).get()
    ?.settingsJson;
}

function readTitleReaderOverrides(db: AppDrizzleDb, mangaId: string): ReaderSettingsOverride {
  return sanitizeReaderSettingsOverride(readReaderRow(db, `title:${mangaId}`));
}

function readGlobalReaderSettings(db: AppDrizzleDb): ReaderSettings {
  return sanitizeReaderSettings(readReaderRow(db, GLOBAL_READER_ID));
}

function writeReaderRow(db: AppDrizzleDb, id: string, settings: ReaderSettingsOverride): void {
  const settingsJson: Record<string, unknown> = { ...settings };
  const updatedAt = new Date().toISOString();
  db.insert(readerPreferences)
    .values({ id, settingsJson, updatedAt })
    .onConflictDoUpdate({ target: readerPreferences.id, set: { settingsJson, updatedAt } })
    .run();
}

function enqueueReaderPreference(db: AppDrizzleDb, id: string): void {
  const row = db.select().from(readerPreferences).where(eq(readerPreferences.id, id)).get();
  if (row !== undefined) {
    enqueueRecordUpsert(db, 'reader_preferences', id, readerPreferencePayload(row));
  }
}

function enqueueThemePreference(db: AppDrizzleDb, id: string): void {
  const row = db.select().from(themePreferences).where(eq(themePreferences.id, id)).get();
  if (row !== undefined) {
    enqueueRecordUpsert(db, 'theme_preferences', id, themePreferencePayload(row));
  }
}

/**
 * Every edit is one host call (or one local transaction on web). Neither a
 * stale window nor SQLite fallback can overwrite another scope or replay a
 * snapshot captured before an unrelated edit.
 */
export async function changeReaderSettings(
  db: AppDrizzleDb,
  input: ChangeReaderSettingsInput,
): Promise<AppResult<void>> {
  return withTransaction(db, (tx) => {
    const id = input.scope === 'global' ? GLOBAL_READER_ID : `title:${input.mangaId}`;
    if (input.patch === null) {
      tx.delete(readerPreferences).where(eq(readerPreferences.id, id)).run();
      enqueueRecordDelete(tx, 'reader_preferences', id);
      return ok(undefined);
    }
    if (input.scope === 'global' && Object.hasOwn(input.patch, 'spreadOffset')) {
      return err(
        createAppError({
          code: 'reader.settings.invalid',
          message: 'Spread offset is a title setting.',
        }),
      );
    }
    const global = readGlobalReaderSettings(tx);
    if (input.scope === 'title') {
      const overrides = { ...readTitleReaderOverrides(tx, input.mangaId), ...input.patch };
      const parsed = validateReaderSettings({ ...global, ...overrides });
      if (!parsed.ok) return err(parsed.error);
      // Every explicitly written field is an override, even today's global
      // value: it must still win if a different global value is saved later.
      writeReaderRow(tx, id, sanitizeReaderSettingsOverride(overrides));
    } else {
      const parsed = validateReaderSettings({ ...global, ...input.patch });
      if (!parsed.ok) return err(parsed.error);
      writeReaderRow(tx, id, parsed.value);
    }
    enqueueReaderPreference(tx, id);
    return ok(undefined);
  });
}

export async function getTitleReaderSettings(
  db: AppDrizzleDb,
  mangaId: string,
): Promise<ReaderSettings> {
  return (await getTitleReaderSettingsLayers(db, mangaId)).settings;
}

/**
 * Replaces a title's choices. Pass the choices, not a merged settings object:
 * a concrete mode, layout or fit in `overrides` is kept as an explicit title
 * choice even when the global row holds the same value.
 */
export async function upsertTitleReaderSettings(
  db: AppDrizzleDb,
  mangaId: string,
  overrides: ReaderSettingsOverride,
): Promise<AppResult<void>> {
  const global = await getReaderSettings(db);
  const parsed = validateReaderSettings({ ...global, ...overrides });
  if (!parsed.ok) return err(parsed.error);
  const stored = normalizeTitleReaderOverrides(global, sanitizeReaderSettingsOverride(overrides));
  withTransaction(db, (tx) => {
    writeReaderRow(tx, `title:${mangaId}`, stored);
    enqueueReaderPreference(tx, `title:${mangaId}`);
  });
  return ok(undefined);
}

export async function resetTitleReaderSettings(db: AppDrizzleDb, mangaId: string): Promise<void> {
  withTransaction(db, (tx) => {
    tx.delete(readerPreferences)
      .where(eq(readerPreferences.id, `title:${mangaId}`))
      .run();
    enqueueRecordDelete(tx, 'reader_preferences', `title:${mangaId}`);
  });
}

export async function getReaderSettings(db: AppDrizzleDb): Promise<ReaderSettings> {
  return readGlobalReaderSettings(db);
}

export async function upsertReaderSettings(
  db: AppDrizzleDb,
  settings: ReaderSettings,
): Promise<AppResult<void>> {
  const parsed = validateReaderSettings(settings);
  if (!parsed.ok) return err(parsed.error);

  withTransaction(db, (tx) => {
    writeReaderRow(tx, GLOBAL_READER_ID, parsed.value);
    enqueueReaderPreference(tx, GLOBAL_READER_ID);
  });
  return ok(undefined);
}

export async function getThemeSettings(db: AppDrizzleDb): Promise<ThemeSettings> {
  const row = db
    .select()
    .from(themePreferences)
    .where(eq(themePreferences.id, GLOBAL_THEME_ID))
    .get();
  // No row is a fresh install: boot into the default theme, Hanko Pop (DESIGN.md §2.6).
  if (row === undefined) return { themeId: 'hanko-pop', dark: false };
  // Rows written before the themeId migration hold a built-in preset id; both are ids.
  return themeSettingsFromRow(row);
}

type ThemePreferenceRow = typeof themePreferences.$inferSelect;

/** Tolerant read: an unknown stored appearance or pet reads as unset / `auto`. */
export function themeSettingsFromRow(row: ThemePreferenceRow): ThemeSettings {
  const appearance = isThemeAppearancePreference(row.appearance) ? row.appearance : undefined;
  const pet = normalizeThemePetPreference(row.pet);
  const statusStyle = normalizeStatusStyle(row.statusStyle);
  const statusAnimation = normalizeStatusAnimation(row.statusAnimation);
  return {
    themeId: row.presetId,
    dark: row.dark,
    ...(appearance !== undefined ? { appearance } : {}),
    ...(pet !== undefined ? { pet } : {}),
    ...(statusStyle !== undefined ? { statusStyle } : {}),
    ...(statusAnimation !== undefined ? { statusAnimation } : {}),
  };
}

export async function upsertThemeSettings(
  db: AppDrizzleDb,
  settings: ThemeSettings,
): Promise<void> {
  const now = new Date().toISOString();
  withTransaction(db, (tx) => {
    tx.insert(themePreferences)
      .values({
        id: GLOBAL_THEME_ID,
        presetId: settings.themeId,
        dark: settings.dark,
        appearance: settings.appearance ?? null,
        pet: settings.pet ?? null,
        statusStyle: settings.statusStyle ?? null,
        statusAnimation: settings.statusAnimation ?? null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: themePreferences.id,
        set: {
          presetId: settings.themeId,
          dark: settings.dark,
          appearance: settings.appearance ?? null,
          pet: settings.pet ?? null,
          statusStyle: settings.statusStyle ?? null,
          statusAnimation: settings.statusAnimation ?? null,
          updatedAt: now,
        },
      })
      .run();
    enqueueThemePreference(tx, GLOBAL_THEME_ID);
  });
}

export async function getAppSettings(db: AppDrizzleDb): Promise<AppSettings> {
  const row = db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, APP_SETTINGS_STORAGE_KEY))
    .get();
  if (row === undefined) return getDefaultAppSettings();
  const parsed = validateAppSettings(row.valueJson);
  if (!parsed.ok) return getDefaultAppSettings();
  return parsed.value;
}

/**
 * The content languages of a profile that never saved anything, written once by setup. It is a
 * default, not a choice: it is not queued for sync, so an account's saved languages win.
 */
export async function seedContentLanguages(
  db: AppDrizzleDb,
  tags: readonly string[],
): Promise<void> {
  const selection = onlyContentLanguages(tags);
  if (selection === undefined) return;
  const stored = storedAppSettingsValue({
    ...getDefaultAppSettings(),
    contentLanguages: selection,
  });
  db.insert(appSettings)
    .values({
      key: APP_SETTINGS_STORAGE_KEY,
      valueJson: stored,
      updatedAt: new Date().toISOString(),
    })
    .onConflictDoNothing()
    .run();
}

export async function upsertAppSettings(
  db: AppDrizzleDb,
  settings: AppSettings,
): Promise<AppResult<void>> {
  const parsed = validateAppSettings(settings);
  if (!parsed.ok) return err(parsed.error);

  const previousRow = db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, APP_SETTINGS_STORAGE_KEY))
    .get();
  const previous =
    previousRow?.valueJson !== null && typeof previousRow?.valueJson === 'object'
      ? (previousRow.valueJson as Record<string, unknown>)
      : {};
  const changed = changedShareableAppSettingFields(previous, parsed.value);
  const stored = storedAppSettingsValue(parsed.value);

  const now = new Date().toISOString();
  withTransaction(db, (tx) => {
    tx.insert(appSettings)
      .values({ key: APP_SETTINGS_STORAGE_KEY, valueJson: stored, updatedAt: now })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { valueJson: stored, updatedAt: now },
      })
      .run();
    for (const field of changed) {
      enqueueAppSettingField(tx, field.key, field.value);
    }
  });
  return ok(undefined);
}

export async function getAppSetting(db: AppDrizzleDb, key: string): Promise<unknown> {
  const row = db.select().from(appSettings).where(eq(appSettings.key, key)).get();
  return row?.valueJson;
}

export async function upsertAppSetting(
  db: AppDrizzleDb,
  key: string,
  value: unknown,
): Promise<void> {
  const now = new Date().toISOString();
  withTransaction(db, (tx) => {
    tx.insert(appSettings)
      .values({ key, valueJson: value, updatedAt: now })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { valueJson: value, updatedAt: now },
      })
      .run();
    enqueueAppSettingField(tx, key, value);
  });
}

/**
 * Whether the signed-in account has completed onboarding, from its synced per-account
 * record. False when signed out or no completion was pulled/recorded yet.
 */
export async function getOnboardingCompleted(db: AppDrizzleDb): Promise<boolean> {
  const session = getSyncSession(db);
  if (session === undefined) return false;
  return readAccountOnboardingCompleted(db, session.accountId);
}

/**
 * Records onboarding completion for the signed-in account locally and enqueues the
 * shareable field for sync. A signed-out guest has no account record: its completion
 * stays in the local `onboarding` row and transfers on the first sign-in.
 */
export async function markOnboardingCompleted(db: AppDrizzleDb, now = Date.now()): Promise<void> {
  const session = getSyncSession(db);
  if (session === undefined) return;
  writeAccountOnboardingCompleted(db, session.accountId, now, true);
}

export async function deleteAppSetting(db: AppDrizzleDb, key: string): Promise<void> {
  withTransaction(db, (tx) => {
    tx.delete(appSettings).where(eq(appSettings.key, key)).run();
    enqueueAppSettingField(tx, key, null);
  });
}

export async function getProviderSettingsRecord(
  db: AppDrizzleDb,
  providerId: string,
): Promise<{ readonly label?: string; readonly settings: Record<string, unknown> } | undefined> {
  const row = db
    .select()
    .from(providerSettings)
    .where(eq(providerSettings.providerId, providerId))
    .get();
  if (row === undefined) return undefined;
  return {
    ...(row.label !== null && row.label !== undefined && row.label !== ''
      ? { label: row.label }
      : {}),
    settings: row.settingsJson,
  };
}

export async function upsertProviderSettingsRecord(
  db: AppDrizzleDb,
  input: {
    readonly providerId: string;
    readonly label?: string;
    readonly settings: Record<string, unknown>;
  },
): Promise<void> {
  const now = new Date().toISOString();
  const previous = db
    .select({ settingsJson: providerSettings.settingsJson })
    .from(providerSettings)
    .where(eq(providerSettings.providerId, input.providerId))
    .get();
  const changed = changedShareableProviderSettingFields(
    input.providerId,
    previous?.settingsJson ?? {},
    input.settings,
  );
  withTransaction(db, (tx) => {
    tx.insert(providerSettings)
      .values({
        providerId: input.providerId,
        label: input.label,
        settingsJson: input.settings,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: providerSettings.providerId,
        set: {
          label: input.label,
          settingsJson: input.settings,
          updatedAt: now,
        },
      })
      .run();
    for (const field of changed) {
      enqueueProviderSettingField(tx, input.providerId, field.key, field.value);
    }
  });
}
