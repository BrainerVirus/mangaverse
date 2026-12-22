import type { LocalDataHandle } from '@/data/local-data-handle';
import type { PageSource, ProgressStore } from '@app/reader/core';
import { fetchReaderPage } from './data/fetch-reader-page.js';
import { persistReaderProgress } from './data/persist-reader-progress.js';

export { persistReaderProgress } from './data/persist-reader-progress.js';
export { ReaderChapterPicker } from './components/ReaderChapterPicker.js';
export { readerTapHintMemory } from './tap-hint-memory.js';
export { LocalizedReaderScreen } from './components/LocalizedReaderScreen.js';

export function createReaderDataPorts(db: LocalDataHandle): {
  readonly pageSource: PageSource;
  readonly progressStore: ProgressStore;
} {
  return {
    pageSource: (chapterId) => fetchReaderPage(db, chapterId),
    progressStore: (event) => persistReaderProgress(db, event),
  };
}
