import { z } from 'zod';

import {
  contentSelectionSchema,
  legacyContentSelection,
  legacyLanguageProjection,
} from './content-selection.js';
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
    },
    { error: 'App settings must be an object.' },
  )
  .superRefine(checkDnsSettings);

type AppSettingsShape = z.infer<typeof appSettingsSchema>;

/** The stored settings record. Content languages are one atomic value. */
export type AppSettings = Readonly<AppSettingsShape>;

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
    locale: 'system',
    imageCacheLimitBytes: DEFAULT_IMAGE_CACHE_LIMIT_BYTES,
    dnsResolver: 'system',
    dnsCustomUrl: '',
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
