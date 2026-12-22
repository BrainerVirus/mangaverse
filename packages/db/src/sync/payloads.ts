import { appSettingSyncPolicy, providerSettingSyncPolicy } from '@app/shared';
import type {
  categories,
  chapterReadState,
  libraryEntries,
  mangaIdentities,
  mangaProviderMappings,
  readerPreferences,
  themePreferences,
  themes,
} from '../schema.js';

/**
 * Portable projections per collection. Each builder drops local-only ids (such as a
 * library entry's row id) and keeps the fields a second device needs to rebuild the row.
 * The stable key is built by the caller from the same row, and travels as `record_key`.
 */

type IdentityRow = typeof mangaIdentities.$inferSelect;
type MappingRow = typeof mangaProviderMappings.$inferSelect;
type CategoryRow = typeof categories.$inferSelect;
type LibraryEntryRow = typeof libraryEntries.$inferSelect;
type ReadStateRow = typeof chapterReadState.$inferSelect;
type ReaderPreferenceRow = typeof readerPreferences.$inferSelect;
type ThemePreferenceRow = typeof themePreferences.$inferSelect;
type ThemeRow = typeof themes.$inferSelect;

function defined<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

export function identityPayload(row: IdentityRow): Record<string, unknown> {
  return {
    id: row.id,
    canonicalTitle: row.canonicalTitle,
    status: row.status,
    contentRating: row.contentRating,
    language: row.language,
    description: row.description,
    coverImageUrl: row.coverImageUrl,
    merged: row.merged,
    mergedFromIds: row.mergedFromIdsJson,
    userOverrides: row.userOverridesJson,
    defaultProviderMappingId: row.defaultProviderMappingId,
    preferredChapterSourceId: row.preferredChapterSourceId,
    chapterSelection: row.chapterSelectionJson,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mappingPayload(row: MappingRow): Record<string, unknown> {
  return {
    id: row.id,
    mangaId: row.mangaId,
    providerId: row.providerId,
    providerMangaId: row.providerMangaId,
    providerTitle: row.providerTitle,
    providerUrl: row.providerUrl,
  };
}

export function categoryPayload(row: CategoryRow): Record<string, unknown> {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    pinned: row.pinned,
    sortIndex: row.sortIndex,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function libraryEntryPayload(row: LibraryEntryRow): Record<string, unknown> {
  return {
    mangaId: row.mangaId,
    favorite: row.favorite,
    status: row.status,
    unreadCount: row.unreadCount,
    lastReadChapterId: row.lastReadChapterId,
    activeProviderMappingId: row.activeProviderMappingId,
    progressPercent: row.progressPercent,
    notes: row.notes,
    addedAt: row.addedAt,
    updatedAt: row.updatedAt,
  };
}

export function membershipPayload(mangaId: string, categoryId: string): Record<string, unknown> {
  return { mangaId, categoryId };
}

/**
 * Chapter read state carries the provider identity so the key is mapping + provider
 * chapter id, and a second device can attach it once its own chapter rows exist.
 */
export function chapterReadStatePayload(
  row: ReadStateRow,
  chapter: {
    readonly providerChapterId: string | null;
    readonly releaseId?: string | null;
    readonly providerId: string | null;
  },
  mapping: { readonly providerId: string; readonly providerMangaId: string } | undefined,
): Record<string, unknown> | undefined {
  const providerChapterId =
    defined(chapter.providerChapterId) && chapter.providerChapterId !== ''
      ? chapter.providerChapterId
      : undefined;
  const releaseId =
    defined(chapter.releaseId) && chapter.releaseId !== '' ? chapter.releaseId : undefined;
  if (mapping === undefined || (providerChapterId === undefined && releaseId === undefined)) {
    return undefined;
  }
  return {
    mangaId: row.mangaId,
    providerId: mapping.providerId,
    providerMangaId: mapping.providerMangaId,
    // `releaseId` is the stable attachment key when a source's raw request id
    // diverges from its release (S8/S16); `providerChapterId` stays the raw id
    // for pre-S16 clients and legacy unresolved rows. Both are portable; neither
    // is a local row id or path.
    ...(releaseId !== undefined ? { releaseId } : {}),
    ...(providerChapterId !== undefined ? { providerChapterId } : {}),
    readPercent: row.readPercent,
    lastPageIndex: row.lastPageIndex,
    completed: row.completed,
    startedAt: row.startedAt,
    updatedAt: row.updatedAt,
  };
}

export function readerPreferencePayload(row: ReaderPreferenceRow): Record<string, unknown> {
  return { id: row.id, settings: row.settingsJson, updatedAt: row.updatedAt };
}

export function themePreferencePayload(row: ThemePreferenceRow): Record<string, unknown> {
  return {
    id: row.id,
    presetId: row.presetId,
    dark: row.dark,
    // Optional additions: only sent when set, so older devices and payloads are unchanged.
    ...(row.appearance !== null ? { appearance: row.appearance } : {}),
    ...(row.pet !== null ? { pet: row.pet } : {}),
    ...(row.statusStyle !== null ? { statusStyle: row.statusStyle } : {}),
    ...(row.statusAnimation !== null ? { statusAnimation: row.statusAnimation } : {}),
    updatedAt: row.updatedAt,
  };
}

export function themePayload(row: ThemeRow): Record<string, unknown> {
  return {
    id: row.id,
    name: row.name,
    definition: row.definitionJson,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * The app-setting fields that changed between two blobs and are shareable. Unmarked and
 * device-only keys are dropped, so a whole-blob write only enqueues what may leave.
 */
export function changedShareableAppSettingFields(
  previous: Readonly<Record<string, unknown>>,
  next: Readonly<Record<string, unknown>>,
): { readonly key: string; readonly value: unknown }[] {
  const changed: { key: string; value: unknown }[] = [];
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
  for (const key of keys) {
    if (appSettingSyncPolicy(key) !== 'share') continue;
    const before = previous[key];
    const after = next[key];
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      changed.push({ key, value: after ?? null });
    }
  }
  return changed;
}

/** The provider-setting fields that changed and are shareable (none by default). */
export function changedShareableProviderSettingFields(
  providerId: string,
  previous: Readonly<Record<string, unknown>>,
  next: Readonly<Record<string, unknown>>,
): { readonly key: string; readonly value: unknown }[] {
  const changed: { key: string; value: unknown }[] = [];
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
  for (const key of keys) {
    if (providerSettingSyncPolicy(providerId, key) !== 'share') continue;
    const before = previous[key];
    const after = next[key];
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      changed.push({ key, value: after ?? null });
    }
  }
  return changed;
}
