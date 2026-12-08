/**
 * Which per-field settings leave the device (docs/overhaul/08-sync.md, table coverage:
 * "Sync, per field"). A key is marked `share` or `device`; an unmarked key stays on the
 * device, so an unknown or future setting is never sent until it is classified here.
 *
 * The server cannot know the client schema (see supabase/README.md), so the client owns
 * this filter. Settings that describe the machine (cache budget, memory profile, DNS
 * resolver) are device-only; presentation preferences a reader expects to follow them to
 * another device are shareable.
 */

export type SettingSyncPolicy = 'share' | 'device';

/** app_settings keys (the JSON blob under `global`) and their sync policy. */
const APP_SETTING_POLICY: Readonly<Record<string, SettingSyncPolicy>> = {
  explicitContent: 'share',
  showProviderErrors: 'share',
  preferredLanguages: 'share',
  reduceMotion: 'share',
  reduceTransparency: 'share',
  locale: 'share',
  imageCacheLimitBytes: 'device',
  lowMemoryMode: 'device',
  dnsResolver: 'device',
  dnsCustomUrl: 'device',
};

/** Unmarked keys stay on the device. */
export function appSettingSyncPolicy(key: string): SettingSyncPolicy {
  return APP_SETTING_POLICY[key] ?? 'device';
}

/**
 * provider_settings keys are provider-defined and have no schema marking yet, so every
 * key stays device-only (the safe default). A provider that later declares shareable
 * keys adds them here.
 */
const PROVIDER_SETTING_POLICY: Readonly<
  Record<string, Readonly<Record<string, SettingSyncPolicy>>>
> = {};

/** Unmarked provider keys stay on the device. */
export function providerSettingSyncPolicy(providerId: string, key: string): SettingSyncPolicy {
  return PROVIDER_SETTING_POLICY[providerId]?.[key] ?? 'device';
}
