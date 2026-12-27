/**
 * Which source Discover opens first, and whether the one-time picker has already
 * been offered once two or more sources exist. Stored locally in `app_settings`:
 * an unmarked key stays on this device and is never synced.
 */
import { normalizeLanguageTag, UNKNOWN_LANGUAGE_TAG, type ContentSelection } from '@app/shared';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { getAppSetting, upsertAppSetting } from '@/data/settings-repository';

const DISCOVER_HOME_SOURCE_KEY = 'discover.homeSource';

/**
 * Audited mainstream catalog rankings per base language.
 * Used when the reader has not explicitly pinned a Home shop (or their pinned shop was removed).
 */
export const DEFAULT_HOME_PROVIDER_BY_LANGUAGE: Readonly<Record<string, readonly string[]>> = {
  en: ['weebcentral', 'mangapill', 'mangagoku', 'asurascans', 'mangadex'],
  es: ['zonatmo', 'ikigai', 'apollcomics', 'olympus', 'mangadex'],
};

const FALLBACK_HOME_PROVIDERS: readonly string[] = ['mangadex'];

export interface HomeProviderLanguageContext {
  /** User's configured content language selection from app settings. */
  readonly contentLanguages?: ContentSelection | undefined;
  /** App UI locale (e.g. 'en', 'es', 'es-CL', or 'system'). */
  readonly locale?: string | undefined;
}

function toBaseLanguage(tag: string | undefined): string | undefined {
  if (tag === undefined || tag === 'system') return undefined;
  const language = normalizeLanguageTag(tag)?.split('-')[0];
  return language === undefined || language === UNKNOWN_LANGUAGE_TAG ? undefined : language;
}

/**
 * Derives the reader's primary base language for default Home shop selection:
 * prefers the first explicit content language when set, otherwise falls back to the app UI locale.
 */
export function resolvePrimaryUserLanguage(
  context?: HomeProviderLanguageContext,
): string | undefined {
  if (context === undefined) return undefined;
  if (context.contentLanguages?.kind === 'only') {
    for (const tag of context.contentLanguages.tags) {
      const base = toBaseLanguage(tag);
      if (base !== undefined) return base;
    }
  }
  return toBaseLanguage(context.locale);
}

export interface DiscoverHomeSourcePrefs {
  readonly homeProviderId: string | null;
  readonly promptSeen: boolean;
}

export const DEFAULT_DISCOVER_HOME_SOURCE_PREFS: DiscoverHomeSourcePrefs = {
  homeProviderId: null,
  promptSeen: false,
};

function parsePrefs(raw: unknown): DiscoverHomeSourcePrefs {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return DEFAULT_DISCOVER_HOME_SOURCE_PREFS;
  }
  const record = raw as Record<string, unknown>;
  return {
    homeProviderId:
      typeof record.homeProviderId === 'string' && record.homeProviderId.length > 0
        ? record.homeProviderId
        : null,
    promptSeen: record.promptSeen === true,
  };
}

export async function loadDiscoverHomeSourcePrefs(
  db: LocalDataHandle,
): Promise<DiscoverHomeSourcePrefs> {
  return parsePrefs(await getAppSetting(db, DISCOVER_HOME_SOURCE_KEY));
}

export async function saveDiscoverHomeSource(
  db: LocalDataHandle,
  homeProviderId: string,
): Promise<DiscoverHomeSourcePrefs> {
  const next: DiscoverHomeSourcePrefs = {
    homeProviderId,
    promptSeen: true,
  };
  await upsertAppSetting(db, DISCOVER_HOME_SOURCE_KEY, next);
  return next;
}

export async function dismissDiscoverHomeSourcePrompt(
  db: LocalDataHandle,
  currentHomeProviderId: string | null,
): Promise<DiscoverHomeSourcePrefs> {
  const current = await loadDiscoverHomeSourcePrefs(db);
  const next: DiscoverHomeSourcePrefs = {
    homeProviderId: current.homeProviderId ?? currentHomeProviderId,
    promptSeen: true,
  };
  await upsertAppSetting(db, DISCOVER_HOME_SOURCE_KEY, next);
  return next;
}

/**
 * Picks the home source among the enabled Discover providers:
 * 1. The reader's explicitly saved choice when still installed and enabled.
 * 2. The highest-ranked installed provider for the reader's primary language.
 * 3. Bundled fallback (`mangadex`), or the first enabled provider if unavailable.
 */
export function resolveHomeProviderId(
  providers: readonly { readonly providerId: string }[],
  savedHomeProviderId: string | null | undefined,
  languageContext?: HomeProviderLanguageContext,
): string | null {
  if (providers.length === 0) return null;
  if (
    savedHomeProviderId != null &&
    providers.some((provider) => provider.providerId === savedHomeProviderId)
  ) {
    return savedHomeProviderId;
  }
  const primaryLanguage = resolvePrimaryUserLanguage(languageContext);
  const ranked =
    (primaryLanguage !== undefined
      ? DEFAULT_HOME_PROVIDER_BY_LANGUAGE[primaryLanguage]
      : undefined) ?? FALLBACK_HOME_PROVIDERS;
  for (const candidateId of ranked) {
    if (providers.some((provider) => provider.providerId === candidateId)) {
      return candidateId;
    }
  }
  return providers[0]?.providerId ?? null;
}
