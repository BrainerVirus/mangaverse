import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import type { ListAnnouncementLabels } from '@app/design-system';

/** The catalog copy for screen-reader list announcements (combobox, command, select). */
export function useListAnnouncementLabels(): ListAnnouncementLabels {
  const { t } = useLingui();
  return {
    loading: t({ id: 'chrome.listAnnouncements.loading', message: 'Loading' }),
    noResults: t({ id: 'chrome.listAnnouncements.noResults', message: 'No results' }),
    results: (count) =>
      t({
        id: 'chrome.listAnnouncements.results',
        message: plural(count, { one: '# result', other: '# results' }),
      }),
    removed: (label) => t({ id: 'chrome.listAnnouncements.removed', message: `${label} removed` }),
  };
}
