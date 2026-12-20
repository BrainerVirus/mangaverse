/**
 * Which per-field settings leave the device (docs/overhaul/08-sync.md, table coverage:
 * "Sync, per field"). A key is marked `share` or `device`; an unmarked key stays on the
 * device, so an unknown or future setting is never sent until it is classified here.
 *
 * The server cannot know the client schema (see supabase/README.md), so the client owns
 * this filter. Settings that describe the machine (cache budget, memory profile, DNS
 * resolver) are device-only; presentation preferences a reader expects to follow them to
 * another device are shareable.
 *
 * Two rules keep the content-language choice honest:
 * - `contentLanguages` is one atomic shareable value (proposal §5), not a kind field plus
 *   a list that could arrive in a different order and restore a partial state.
 * - The legacy `preferredLanguages` array is read-compat only and stays on the device, so
 *   an older build cannot push a competing list over the atomic value.
 */

import { getDefaultAppSettings, validateAppSettings } from '../app-settings.js';
import { parseContentSelection, parseProviderContentSelection } from '../content-selection.js';

export type SettingSyncPolicy = 'share' | 'device';

/** app_settings keys (the JSON blob under `global`) and their sync policy. */
const APP_SETTING_POLICY: Readonly<Record<string, SettingSyncPolicy>> = {
  explicitContent: 'share',
  showProviderErrors: 'share',
  contentLanguages: 'share',
  preferredLanguages: 'device',
  reduceMotion: 'share',
  reduceTransparency: 'share',
  suspendCharacterShortcuts: 'share',
  // Reading recap consent is local activity data, so the opt-in stays on the device.
  readingRecapEnabled: 'device',
  locale: 'share',
  // Onboarding completion follows the account so a new tab, browser or device skips
  // onboarding after it was finished once; the local profile still governs guests.
  onboardingCompleted: 'share',
  imageCacheLimitBytes: 'device',
  lowMemoryMode: 'device',
  dnsResolver: 'device',
  dnsCustomUrl: 'device',
  clearanceHelperUrl: 'device',
};

/** Unmarked keys stay on the device. */
export function appSettingSyncPolicy(key: string): SettingSyncPolicy {
  return APP_SETTING_POLICY[key] ?? 'device';
}

/**
 * Provider settings keys the host owns and shares, for every provider. A provider
 * manifest can never declare a shareable key: only this list decides, and its values
 * are validated on pull. Content selection is the one provider preference a reader
 * expects to follow them to another device (proposal §5, §S16); enablement, health,
 * credentials and rate limits stay local.
 */
const PROVIDER_SETTING_POLICY: Readonly<Record<string, SettingSyncPolicy>> = {
  contentSelection: 'share',
};

/** Unmarked provider keys stay on the device, whatever the manifest declares. */
export function providerSettingSyncPolicy(_providerId: string, key: string): SettingSyncPolicy {
  return PROVIDER_SETTING_POLICY[key] ?? 'device';
}

/**
 * A rejected field is recorded as seen: setting fields have no pending queue (unlike
 * records), so leaving the state unrecorded would silently drop the value anyway and
 * lose the HLC comparison a later local edit needs.
 */
export type SettingFieldValueCheck =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false };

const ACCEPT_AS_IS = (value: unknown): SettingFieldValueCheck => ({ ok: true, value });

/**
 * Validates one pulled app setting field before it is merged into the blob.
 *
 * The blob is written whole, so an invalid structured value would discard every
 * unrelated setting on the next read. A device-only or unmarked key is never applied
 * (deny by default, matching upload), and the retired legacy array is acknowledged and
 * ignored so it cannot compete with the atomic value. The atomic content selection is
 * parsed and re-serialized (canonical tags, deduplicated, bounded); other shareable
 * keys keep their historical passthrough behavior.
 */
export function checkPulledAppSettingField(key: string, value: unknown): SettingFieldValueCheck {
  if (appSettingSyncPolicy(key) !== 'share') return { ok: false };
  // A null setting field is the per-field tombstone: the writer deleted the field
  // (or reset it). Apply resets it to the canonical default, never to a null inside
  // the stored blob, which would make the whole blob fail validation and fall back to
  // defaults. See `null` handling in apply.ts.
  if (value === null) return { ok: true, value: null };
  if (key === 'onboardingCompleted') {
    return typeof value === 'boolean' ? { ok: true, value } : { ok: false };
  }
  if (key === 'contentLanguages') {
    const selection = parseContentSelection(value);
    return selection === undefined ? { ok: false } : { ok: true, value: selection };
  }
  // Validate every shareable key against the live settings schema, so a malformed
  // scalar cannot poison the whole blob on the next read.
  const defaults = getDefaultAppSettings();
  const parsed = validateAppSettings({ ...defaults, [key]: value });
  if (!parsed.ok) return { ok: false };
  const normalized = (parsed.value as Readonly<Record<string, unknown>>)[key];
  return normalized === undefined ? { ok: false } : { ok: true, value: normalized };
}

/**
 * Validates one pulled provider setting field. The policy gate already limits this to
 * host-owned keys; the value must still parse as inherit/only/all before it reaches the
 * provider settings record. An unshared key (including a manifest-declared one) is
 * acknowledged and dropped, so an older client's row cannot replay on every pull.
 */
export function checkPulledProviderSettingField(
  providerId: string,
  key: string,
  value: unknown,
): SettingFieldValueCheck {
  if (providerSettingSyncPolicy(providerId, key) !== 'share') return { ok: false };
  // A null field is the tombstone a writer sends when the provider selection is
  // removed (for example on uninstall or reset); apply drops the stored field
  // without touching device-local provider settings or installing anything.
  if (value === null) return { ok: true, value: null };
  if (key !== 'contentSelection') return ACCEPT_AS_IS(value);
  const selection = parseProviderContentSelection(value);
  return selection === undefined ? { ok: false } : { ok: true, value: selection };
}
