import { z } from 'zod';

import {
  contentSelectionSchema,
  legacyContentSelection,
  legacyLanguageProjection,
  parseStrictContentSelection,
} from './content-selection.js';
import { isPlainObject } from './object.js';
import type { AppResult } from './result.js';
import { createAppError, err, ok } from './result.js';

export const APP_SETTINGS_STORAGE_KEY = 'global' as const;

/** Default image cache limit: 500 MiB */
export const DEFAULT_IMAGE_CACHE_LIMIT_BYTES = 524_288_000 as const;

export const MIN_IMAGE_CACHE_LIMIT_BYTES = 52_428_800 as const; // 50 MiB
export const MAX_IMAGE_CACHE_LIMIT_BYTES = 10_737_418_240 as const; // 10 GiB

const UI_LOCALE_PATTERN = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\d{3}))?$/;

const localeMessage = 'locale must be system or a valid locale code.';
const imageCacheLimitBytesMessage =
  'imageCacheLimitBytes must be a number within the allowed cache size range.';

const dnsUrlMessage = 'Enter a valid HTTPS DNS-over-HTTPS URL without credentials or a fragment.';
export const CLEARANCE_HELPER_URL_MESSAGE =
  'Enter an https helper URL, or a loopback http URL (127.0.0.1, localhost or ::1), without credentials, query or fragment.';
const CLEARANCE_HELPER_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const CLEARANCE_HELPER_MAX_URL_LENGTH = 2048;

/**
 * Optional desktop clearance helper base URL: '' disables it (the embedded browser
 * window remains the default). HTTPS is allowed anywhere; plain HTTP is allowed
 * only for loopback personal helper services. Credentials, query and fragment are
 * refused so the URL cannot carry secrets.
 */
export function isValidClearanceHelperUrl(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === '') return true;
  if (trimmed.length > CLEARANCE_HELPER_MAX_URL_LENGTH || /[\s\\{}#?]/.test(trimmed)) {
    return false;
  }
  const url = URL.parse(trimmed);
  if (url === null) return false;
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    return false;
  }
  if (url.protocol === 'https:') return url.hostname.length > 0;
  if (url.protocol !== 'http:') return false;
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return CLEARANCE_HELPER_LOOPBACK_HOSTS.has(host);
}

export function normalizeClearanceHelperUrl(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '' || !isValidClearanceHelperUrl(trimmed)) return '';
  const url = URL.parse(trimmed);
  return url === null ? '' : url.toString().replace(/\/+$/, '');
}

const clearanceHelperUrlSchema = z
  .string({ error: CLEARANCE_HELPER_URL_MESSAGE })
  .trim()
  .max(CLEARANCE_HELPER_MAX_URL_LENGTH, { error: CLEARANCE_HELPER_URL_MESSAGE })
  .refine(isValidClearanceHelperUrl, { error: CLEARANCE_HELPER_URL_MESSAGE })
  .transform(normalizeClearanceHelperUrl)
  .default('');

export const clearanceHelperSettingsSchema = z.strictObject({
  clearanceHelperUrl: clearanceHelperUrlSchema,
});

export type ClearanceHelperSettings = z.output<typeof clearanceHelperSettingsSchema>;

const dnsResolverSchema = z.enum(['system', 'cloudflare', 'google', 'quad9', 'custom'], {
  error: 'Choose a supported DNS resolver.',
});
const dnsSettingsFields = {
  dnsResolver: dnsResolverSchema.default('system'),
  dnsCustomUrl: z
    .string({ error: dnsUrlMessage })
    .trim()
    .max(2048, { error: dnsUrlMessage })
    .refine((value) => {
      if (value === '') return true;
      if (!/^https:\/\//i.test(value) || /[\s\\{}#]/.test(value)) return false;
      const url = URL.parse(value);
      return url !== null && url.username === '' && url.password === '';
    }, dnsUrlMessage)
    .default(''),
};

function checkDnsSettings(value: DnsSettings, context: z.RefinementCtx) {
  if (value.dnsResolver === 'custom' && value.dnsCustomUrl === '') {
    context.addIssue({
      code: 'custom',
      path: ['dnsCustomUrl'],
      message: 'Enter the HTTPS URL for the custom DNS resolver.',
    });
  }
}

export type DnsResolver = z.output<typeof dnsResolverSchema>;
export type DnsSettings = Readonly<{
  dnsResolver: DnsResolver;
  dnsCustomUrl: string;
}>;
export const dnsSettingsSchema = z.strictObject(dnsSettingsFields).superRefine(checkDnsSettings);

const appSettingsSchema = z
  .object(
    {
      explicitContent: z.boolean({ error: 'explicitContent must be boolean.' }),
      showProviderErrors: z.boolean({ error: 'showProviderErrors must be boolean.' }),
      /**
       * One atomic value: `all`, or an ordered `only` list. Read from the legacy
       * `preferredLanguages` array when an older build wrote the blob.
       */
      contentLanguages: contentSelectionSchema,
      lowMemoryMode: z.boolean({ error: 'lowMemoryMode must be boolean.' }),
      reduceMotion: z.boolean({ error: 'reduceMotion must be boolean.' }).default(false),
      reduceTransparency: z
        .boolean({ error: 'reduceTransparency must be boolean.' })
        .default(false),
      /** Turns off single-character (no-modifier) shortcuts for WCAG 2.1.4. */
      suspendCharacterShortcuts: z
        .boolean({ error: 'suspendCharacterShortcuts must be boolean.' })
        .default(false),
      /**
       * Reading recap is opt-in and local-only (owner decision O8c). Missing in a
       * blob saved before the feature existed, which reads as off. Device-only:
       * it stays out of sync and backups, so each device opts in separately.
       */
      readingRecapEnabled: z
        .boolean({ error: 'readingRecapEnabled must be boolean.' })
        .default(false),
      imageCacheLimitBytes: z
        .number({ error: imageCacheLimitBytesMessage })
        .min(MIN_IMAGE_CACHE_LIMIT_BYTES, { error: imageCacheLimitBytesMessage })
        .max(MAX_IMAGE_CACHE_LIMIT_BYTES, { error: imageCacheLimitBytesMessage }),
      locale: z.union(
        [
          z.literal('system'),
          z.string({ error: localeMessage }).regex(UI_LOCALE_PATTERN, { error: localeMessage }),
        ],
        { error: localeMessage },
      ),
      ...dnsSettingsFields,
      clearanceHelperUrl: clearanceHelperUrlSchema,
    },
    { error: 'App settings must be an object.' },
  )
  .superRefine(checkDnsSettings);

type AppSettingsShape = z.infer<typeof appSettingsSchema>;

/** The stored settings record. Content languages are one atomic value. */
export type AppSettings = Readonly<AppSettingsShape>;

/**
 * The app settings a local backup carries and restores: the host-owned
 * shareable presentation/locale/content fields from the S8 sync policy. Device
 * settings (cache budget, low-memory, DNS) are local to the machine and are
 * never exported or overwritten by a restore (proposal §7, §S11).
 */
export const BACKUP_APP_SETTING_KEYS = [
  'explicitContent',
  'showProviderErrors',
  'contentLanguages',
  'reduceMotion',
  'reduceTransparency',
  'suspendCharacterShortcuts',
  'locale',
] as const satisfies readonly (keyof AppSettings)[];

export type BackupAppSettings = Readonly<
  Pick<AppSettings, (typeof BACKUP_APP_SETTING_KEYS)[number]>
>;

export function shareableAppSettings(settings: AppSettings): BackupAppSettings {
  return {
    explicitContent: settings.explicitContent,
    showProviderErrors: settings.showProviderErrors,
    contentLanguages: settings.contentLanguages,
    reduceMotion: settings.reduceMotion,
    reduceTransparency: settings.reduceTransparency,
    suspendCharacterShortcuts: settings.suspendCharacterShortcuts,
    locale: settings.locale,
  };
}

/**
 * Validates a backup's app-settings section against the live settings contract,
 * filling fields older files predate with defaults and adapting a pre-S8
 * `preferredLanguages` array through the same adapter as live reads. The
 * canonical result carries only the shareable projection; device fields and
 * unknown keys are ignored here and reported by the codec as refused fields.
 */
export function validateBackupAppSettings(input: unknown): AppResult<BackupAppSettings> {
  if (!isPlainObject(input)) {
    return err(
      createAppError({
        code: 'app.settings.invalid',
        message: 'App settings must be an object.',
      }),
    );
  }
  const raw = input as Record<string, unknown>;
  const hasOwn = (key: string): boolean => Object.hasOwn(raw, key);
  const candidate: Record<string, unknown> = { ...getDefaultAppSettings() };
  for (const key of BACKUP_APP_SETTING_KEYS) {
    if (hasOwn(key)) candidate[key] = raw[key];
  }
  // A pre-S8 v4 file has only the legacy array; parse it through the strict
  // canonical selection path so a malformed list cannot be narrowed silently.
  if (!hasOwn('contentLanguages') && hasOwn('preferredLanguages')) {
    const { contentLanguages: _defaultSelection, ...rest } = candidate;
    const legacy = legacyContentSelection(raw['preferredLanguages']);
    if (legacy === undefined) {
      return err(
        createAppError({
          code: 'app.settings.invalid',
          message: 'preferredLanguages must be a non-empty list of valid language codes.',
        }),
      );
    }
    return finishBackupAppSettings({ ...rest, contentLanguages: legacy });
  }
  if (hasOwn('contentLanguages')) {
    const strict = parseStrictContentSelection(raw['contentLanguages']);
    if (strict === undefined) {
      return err(
        createAppError({
          code: 'app.settings.invalid',
          message:
            'contentLanguages must be all languages or a non-empty bounded list of language codes.',
        }),
      );
    }
    candidate['contentLanguages'] = strict;
  }
  return finishBackupAppSettings(candidate);
}

function finishBackupAppSettings(candidate: Record<string, unknown>): AppResult<BackupAppSettings> {
  const parsed = validateAppSettings(candidate);
  if (!parsed.ok) return err(parsed.error);
  return ok(shareableAppSettings(parsed.value));
}

/** Keys present in a raw backup app-settings section that this build does not restore. */
export function refusedBackupAppSettingKeys(input: unknown): readonly string[] {
  if (!isPlainObject(input)) return [];
  const raw = input as Record<string, unknown>;
  const adaptedLegacy =
    !Object.hasOwn(raw, 'contentLanguages') &&
    Object.hasOwn(raw, 'preferredLanguages') &&
    legacyContentSelection(raw['preferredLanguages']) !== undefined;
  return Object.keys(raw).filter((key) => {
    if ((BACKUP_APP_SETTING_KEYS as readonly string[]).includes(key)) return false;
    if (key === 'preferredLanguages' && adaptedLegacy) return false;
    return true;
  });
}

export function getDefaultAppSettings(): AppSettings {
  return {
    explicitContent: false,
    showProviderErrors: true,
    // A never-chosen profile accepts every verified translation. An explicit
    // app choice (including a migrated legacy ['en']) is stored and applies.
    contentLanguages: { kind: 'all' },
    lowMemoryMode: false,
    reduceMotion: false,
    reduceTransparency: false,
    suspendCharacterShortcuts: false,
    readingRecapEnabled: false,
    locale: 'system',
    imageCacheLimitBytes: DEFAULT_IMAGE_CACHE_LIMIT_BYTES,
    dnsResolver: 'system',
    dnsCustomUrl: '',
    clearanceHelperUrl: '',
  };
}

/**
 * Reads the old shape once: a stored `preferredLanguages` array is the `only`
 * selection it really meant. The new field always wins when both exist, so a
 * value written by an older build never competes with the atomic one.
 */
function adaptStoredAppSettings(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return input;
  const { preferredLanguages, ...rest } = input as Record<string, unknown>;
  const legacy = legacyContentSelection(preferredLanguages);
  if (rest['contentLanguages'] === undefined && legacy !== undefined) {
    rest['contentLanguages'] = legacy;
  }
  return rest;
}

export function validateAppSettings(input: unknown): AppResult<AppSettings> {
  const result = appSettingsSchema.safeParse(adaptStoredAppSettings(input));
  if (result.success) return ok(result.data);

  return err(
    createAppError({
      code: 'app.settings.invalid',
      message: result.error.issues[0]?.message ?? 'Invalid app settings.',
    }),
  );
}

/**
 * The record written to storage: the new atomic field plus a legacy array
 * projection only while that projection is lossless for an older client.
 * `all` and tags the old pattern cannot express are omitted rather than
 * flattened into a list that would mean something else.
 */
export function storedAppSettingsValue(settings: AppSettings): Record<string, unknown> {
  const legacy = legacyLanguageProjection(settings.contentLanguages);
  return { ...settings, ...(legacy !== undefined ? { preferredLanguages: legacy } : {}) };
}
