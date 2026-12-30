import {
  chapterLanguageAllowed,
  languageRank,
  normalizeChapterLanguage,
  normalizeDeclaredLanguages,
  releaseLanguageOrder,
  type Chapter,
  type ContentSelection,
} from '@app/shared';

/**
 * The languages the chapter picker's drum has a face for: the ones the settings choose that this
 * title has at this source (saved, or offered and fetchable), plus the title's own choice and the
 * open chapter's language. With every language chosen, the saved ones. The order is the settings'
 * and does not depend on the face in front.
 */
export function readerLanguageFaces(input: {
  readonly saved: readonly Chapter[];
  /** What the source says the title has; empty when it cannot be asked. */
  readonly offered: readonly string[];
  /** The source's own setting, else the app's. */
  readonly settings: ContentSelection;
  readonly title: ContentSelection | undefined;
  /** The open chapter's language. */
  readonly open: string;
  readonly appLocale: string;
}): readonly string[] {
  const { settings, title, open } = input;
  const saved = new Set(input.saved.map((chapter) => normalizeChapterLanguage(chapter.language)));
  const chooses = (selection: ContentSelection, tag: string) =>
    selection.kind === 'all' ? saved.has(tag) : chapterLanguageAllowed(selection.tags, tag);
  const order =
    settings.kind === 'only' ? settings.tags : releaseLanguageOrder(undefined, input.appLocale);
  const titleOrder = title?.kind === 'only' ? title.tags : [];
  return normalizeDeclaredLanguages([...saved, ...input.offered, open])
    .filter(
      (tag) =>
        tag === open || chooses(settings, tag) || (title !== undefined && chooses(title, tag)),
    )
    .sort(
      (a, b) =>
        languageRank(a, order) - languageRank(b, order) ||
        languageRank(a, titleOrder) - languageRank(b, titleOrder) ||
        (a < b ? -1 : 1),
    );
}

/** One language's chapters, in reading order. */
export function chaptersOfLanguage(chapters: readonly Chapter[], tag: string): readonly Chapter[] {
  return chapters
    .filter((chapter) => normalizeChapterLanguage(chapter.language) === tag)
    .sort((left, right) => left.index - right.index || left.id.localeCompare(right.id));
}

/** The chapter with the number being read, else the closest one; of two as close, the earlier. */
export function closestChapter(chapters: readonly Chapter[], number: number): Chapter | undefined {
  return chapters.reduce<Chapter | undefined>((best, chapter) => {
    if (best === undefined) return chapter;
    const gap = Math.abs(chapter.index - number) - Math.abs(best.index - number);
    return gap < 0 || (gap === 0 && chapter.index < best.index) ? chapter : best;
  }, undefined);
}
