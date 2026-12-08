/**
 * Stable keys per record type (docs/overhaul/08-sync.md, S10). Local row ids differ
 * between devices, so a synced record is addressed by the key below, and the payload
 * carries the row's portable fields. The server stores `record_key` as text and never
 * derives it, so these builders are the single source of truth on the client.
 *
 * Null-byte separators keep components unambiguous even when a provider id contains a
 * character a joined key would share.
 */

/**
 * Length-prefixes each component (`length:value`), so a component that happens to contain
 * the separator or a colon cannot shift the boundary. Unambiguous, stable and parseable.
 */
function parts(...values: readonly (string | number)[]): string {
  return values
    .map((value) => {
      const text = String(value);
      return `${text.length}:${text}`;
    })
    .join('');
}

/** Reads back the components written by `parts`. */
export function keyParts(key: string): string[] {
  const out: string[] = [];
  let index = 0;
  while (index < key.length) {
    const colon = key.indexOf(':', index);
    if (colon < 0) return out;
    const length = Number(key.slice(index, colon));
    if (!Number.isInteger(length) || length < 0) return out;
    const start = colon + 1;
    out.push(key.slice(start, start + length));
    index = start + length;
  }
  return out;
}

/** Manga identity, category, custom theme, saved search, registry: its UUID. */
export function identityKey(id: string): string {
  return id;
}

/** Provider mapping: provider id plus provider manga id. */
export function providerMappingKey(providerId: string, providerMangaId: string): string {
  return parts(providerId, providerMangaId);
}

/** Chapter read state: mapping key plus provider chapter id, so it can precede chapters. */
export function chapterReadStateKey(
  providerId: string,
  providerMangaId: string,
  providerChapterId: string,
): string {
  return parts(providerId, providerMangaId, providerChapterId);
}

/** Library entry and overrides: identity UUID. */
export function libraryEntryKey(identityId: string): string {
  return identityId;
}

/** Category membership: identity UUID plus category UUID. */
export function categoryMembershipKey(identityId: string, categoryId: string): string {
  return parts(identityId, categoryId);
}

/** Installed extension: provider id. */
export function installedExtensionKey(providerId: string): string {
  return providerId;
}

/** Alternate title: identity UUID plus locale plus value. */
export function mangaTitleKey(identityId: string, locale: string, value: string): string {
  return parts(identityId, locale, value);
}

/** Tracking link: identity UUID plus service. */
export function trackingLinkKey(identityId: string, service: string): string {
  return parts(identityId, service);
}

/**
 * Reader or theme preferences: the row id (the global id, or the per-title id derived
 * from the identity UUID).
 */
export function preferenceKey(rowId: string): string {
  return rowId;
}

/** App setting: the setting key. */
export function appSettingKey(key: string): string {
  return key;
}

/** Provider setting: provider id plus setting key. */
export function providerSettingKey(providerId: string, key: string): string {
  return parts(providerId, key);
}

/**
 * Reads the provider a chapter read-state payload names, from a payload that may hold
 * either a full mapping key or the split provider fields. Used by the apply step to
 * hold a dependent until its mapping arrives.
 */
export function isSameRecordKey(left: string, right: string): boolean {
  return left === right;
}
