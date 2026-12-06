import { eq } from 'drizzle-orm';
import type { AppResult } from '@app/shared';
import {
  createAppError,
  err,
  ok,
  APP_SETTINGS_STORAGE_KEY,
  getDefaultAppSettings,
  normalizeTitleReaderOverrides,
  sanitizeReaderSettings,
  sanitizeReaderSettingsOverride,
  validateAppSettings,
  validateReaderSettings,
  type AppSettings,
  type ReaderSettings,
  type ReaderSettingsOverride,
  type ThemeSettings,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { appSettings, providerSettings, readerPreferences, themePreferences } from '../schema.js';
import { withTransaction } from '../transactions.js';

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
  writeReaderRow(db, `title:${mangaId}`, stored);
  return ok(undefined);
}

export async function resetTitleReaderSettings(db: AppDrizzleDb, mangaId: string): Promise<void> {
  await db.delete(readerPreferences).where(eq(readerPreferences.id, `title:${mangaId}`));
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

  writeReaderRow(db, GLOBAL_READER_ID, parsed.value);
  return ok(undefined);
}

export async function getThemeSettings(db: AppDrizzleDb): Promise<ThemeSettings> {
  const row = db
    .select()
    .from(themePreferences)
    .where(eq(themePreferences.id, GLOBAL_THEME_ID))
    .get();
  if (row === undefined) return { themeId: 'default', dark: false };
  // Rows written before the themeId migration hold a built-in preset id; both are ids.
  return { themeId: row.presetId, dark: row.dark };
}

export async function upsertThemeSettings(
  db: AppDrizzleDb,
  settings: ThemeSettings,
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .insert(themePreferences)
    .values({
      id: GLOBAL_THEME_ID,
      presetId: settings.themeId,
      dark: settings.dark,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: themePreferences.id,
      set: { presetId: settings.themeId, dark: settings.dark, updatedAt: now },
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

export async function upsertAppSettings(
  db: AppDrizzleDb,
  settings: AppSettings,
): Promise<AppResult<void>> {
  const parsed = validateAppSettings(settings);
  if (!parsed.ok) return err(parsed.error);

  const now = new Date().toISOString();
  await db
    .insert(appSettings)
    .values({ key: APP_SETTINGS_STORAGE_KEY, valueJson: parsed.value, updatedAt: now })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { valueJson: parsed.value, updatedAt: now },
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
  await db
    .insert(appSettings)
    .values({ key, valueJson: value, updatedAt: now })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { valueJson: value, updatedAt: now },
    });
}

export async function deleteAppSetting(db: AppDrizzleDb, key: string): Promise<void> {
  await db.delete(appSettings).where(eq(appSettings.key, key));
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
  await db
    .insert(providerSettings)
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
    });
}
