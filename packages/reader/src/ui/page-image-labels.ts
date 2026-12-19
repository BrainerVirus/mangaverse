import { IMAGE_FORMAT_ERROR_MESSAGES } from '@app/shared';

export type PageImageFormatFailureCode =
  | 'unsupported-format'
  | 'unrecognized-format'
  | 'mime-mismatch';

const FORMAT_FAILURE_MESSAGES: Readonly<Record<PageImageFormatFailureCode, string>> = {
  'unsupported-format': IMAGE_FORMAT_ERROR_MESSAGES.unsupported,
  'unrecognized-format': IMAGE_FORMAT_ERROR_MESSAGES.unrecognized,
  'mime-mismatch': IMAGE_FORMAT_ERROR_MESSAGES.mismatch,
};

export interface CachedPageImageLabels {
  /** The generic failure line, with the 1-based page number. */
  readonly loadFailed: (pageNumber: number) => string;
  /** The one-line reason under a page that did not load. */
  readonly loadFailedReason: string;
  readonly retry: string;
  readonly skipPage: string;
  readonly back: string;
  /** The format failure heading. */
  readonly cannotDisplay: string;
  /** The format failure body, keyed by the typed failure code. */
  readonly formatFailure: (code: PageImageFormatFailureCode) => string;
}

export const DEFAULT_CACHED_PAGE_IMAGE_LABELS: CachedPageImageLabels = {
  loadFailed: (pageNumber) => `Page ${pageNumber} didn't load`,
  loadFailedReason: 'The page image could not be loaded. Try again.',
  retry: 'Retry',
  skipPage: 'Skip page',
  back: 'Back',
  cannotDisplay: 'This page can’t be displayed',
  formatFailure: (code) => FORMAT_FAILURE_MESSAGES[code],
};
