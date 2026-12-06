import type { ReaderSettings } from '@app/shared';
import type { ReaderPageData } from './reader-page-data.js';
import type { ResolvedReadingMode } from './resolve-reader-settings.js';
import { toReaderEngineSettings } from './to-reader-engine-settings.js';
import type { ReaderSettingsScope } from './types.js';

type PagedDirection = Exclude<ResolvedReadingMode, 'vertical'>;

function isPagedDirection(mode: ReaderSettings['readingMode'] | undefined): mode is PagedDirection {
  return mode === 'rtl' || mode === 'ltr';
}

/**
 * Choosing a concrete page layout while the strip is showing asks for paged
 * reading, so the change also needs a paged direction. It is the direction the
 * reader last showed paged in this session, then the global row's paged
 * direction, then the merged settings' paged direction, then left-to-right only
 * when none exists. The direction is preserved rather than reset, and an Auto
 * layout leaves the strip alone. A change that names a reading mode itself is
 * left alone, so switching direction deliberately still works.
 */
export function withPagedDirectionOnLeavingStrip(
  patch: Partial<ReaderSettings>,
  input: {
    readonly shownMode: ResolvedReadingMode;
    readonly lastPagedDirection: PagedDirection | null;
    readonly globalSettings: ReaderSettings | undefined;
    /** The merged settings, when the caller has them: a saved paged direction. */
    readonly settings?: ReaderSettings | undefined;
  },
): Partial<ReaderSettings> {
  if (input.shownMode !== 'vertical') return patch;
  if (patch.pageLayout === undefined || patch.pageLayout === 'auto') return patch;
  if (patch.readingMode !== undefined) return patch;
  const globalMode = input.globalSettings?.readingMode;
  const mergedMode = input.settings?.readingMode;
  const readingMode =
    input.lastPagedDirection ??
    (isPagedDirection(globalMode) ? globalMode : isPagedDirection(mergedMode) ? mergedMode : 'ltr');
  return { ...patch, readingMode };
}

/**
 * The reader data after a settings change, before it is saved (spec R7).
 * "This title" adds to the title's choices. "All titles" changes the defaults
 * and leaves explicit title choices in place.
 */
export function applyReaderSettingsChange(
  data: ReaderPageData,
  patch: Partial<ReaderSettings>,
  scope: ReaderSettingsScope,
): ReaderPageData {
  const global = data.globalSettings ?? data.settings;
  const globalSettings = scope === 'global' ? { ...global, ...patch } : global;
  const titleOverrides =
    scope === 'title' ? { ...data.titleOverrides, ...patch } : (data.titleOverrides ?? {});
  return withSettingsLayers(data, globalSettings, titleOverrides);
}

/**
 * The reader data after "Reset title settings", before it is saved: the title
 * keeps no choices of its own and reads the defaults. The defaults are untouched.
 */
export function resetReaderTitleSettings(data: ReaderPageData): ReaderPageData {
  return withSettingsLayers(data, data.globalSettings ?? data.settings, {});
}

function withSettingsLayers(
  data: ReaderPageData,
  globalSettings: ReaderSettings,
  titleOverrides: NonNullable<ReaderPageData['titleOverrides']>,
): ReaderPageData {
  const settings = { ...globalSettings, ...titleOverrides };
  return {
    ...data,
    globalSettings,
    titleOverrides,
    settings,
    engineSettings: toReaderEngineSettings(settings, {
      globalSettings,
      titleOverrides,
      tags: data.titleTags,
      pages: data.chapter.pages,
    }),
  };
}
