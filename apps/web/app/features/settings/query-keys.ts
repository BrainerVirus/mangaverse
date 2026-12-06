export const settingsQueryKeys = {
  all: ['settings'] as const,
  app: () => [...settingsQueryKeys.all, 'app'] as const,
  reader: () => [...settingsQueryKeys.all, 'reader'] as const,
  readerChapter: (title: string | undefined, chapter: string | undefined) =>
    [...settingsQueryKeys.all, 'reader-chapter', title, chapter] as const,
} as const;
