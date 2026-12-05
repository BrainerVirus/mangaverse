import type { ChapterId } from '@app/shared';
import type { ReaderPageData } from './reader-page-data.js';
import type { ReaderProgressEvent } from './types.js';

/** Load the local chapter and its resume/settings snapshot. */
export type PageSource = (chapterId: ChapterId) => Promise<ReaderPageData | undefined>;

/** Commit a checkpoint, rejecting when persistence fails. */
export type ProgressStore = (event: ReaderProgressEvent) => Promise<void>;
