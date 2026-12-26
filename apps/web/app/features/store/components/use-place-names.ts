import { useLingui } from '@lingui/react/macro';

import { languageDisplayName } from '@/lib/language-options.js';

import type { StorePlace } from '../model/streets.js';
import { KIND_LABELS } from './store-labels.js';

/** What a street and a part of it are called, in the list and on the arches. */
export function usePlaceNames() {
  const { t, i18n } = useLingui();
  return {
    street: (language: StorePlace['language']) =>
      language === null
        ? t({ id: 'store.street.more', message: 'More languages' })
        : languageDisplayName(language, i18n.locale),
    /** The heading of a street's list: "In Spanish". */
    section: (language: StorePlace['language']) => {
      if (language === null) return t({ id: 'store.street.more', message: 'More languages' });
      const name = languageDisplayName(language, i18n.locale, 'inline');
      return t({
        id: 'store.street.section',
        comment: 'Heading over the sources in one language, for example "In Spanish".',
        message: `In ${name}`,
      });
    },
    /** On a chip, where every letter counts. */
    chip: (language: StorePlace['language']) =>
      language === null
        ? t({
            id: 'store.street.others',
            comment: 'Short button after "Spanish" and "English": all the other languages.',
            message: 'Others',
          })
        : languageDisplayName(language, i18n.locale),
    kind: (kind: NonNullable<StorePlace['kind']>) =>
      kind === 'other'
        ? t({ id: 'store.kind.other', message: 'Other' })
        : i18n._(KIND_LABELS[kind]),
  };
}
