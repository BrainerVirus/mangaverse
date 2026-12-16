import type { I18n, MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import type { LibraryStatus } from '@app/shared';

/** Library reading-status choices as catalog descriptors, keyed by the stored value. */
export const LIBRARY_STATUS_ENTRIES: readonly {
  readonly value: LibraryStatus;
  readonly label: MessageDescriptor;
}[] = [
  { value: 'reading', label: msg({ id: 'library.status.reading', message: 'Reading' }) },
  { value: 'completed', label: msg({ id: 'library.status.completed', message: 'Completed' }) },
  { value: 'on_hold', label: msg({ id: 'library.status.on_hold', message: 'On hold' }) },
  { value: 'dropped', label: msg({ id: 'library.status.dropped', message: 'Dropped' }) },
  { value: 'planned', label: msg({ id: 'library.status.planned', message: 'Planned' }) },
];

/** Resolves the reading-status label in the active catalog; unknown statuses pass through. */
export function localizeLibraryStatus(i18n: I18n, status: string): string {
  const descriptor = LIBRARY_STATUS_ENTRIES.find((entry) => entry.value === status)?.label;
  return descriptor === undefined ? status : i18n._(descriptor);
}
