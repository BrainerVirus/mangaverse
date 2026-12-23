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
    kind: (kind: NonNullable<StorePlace['kind']>) =>
      kind === 'other'
        ? t({ id: 'store.kind.other', message: 'Other' })
        : i18n._(KIND_LABELS[kind]),
  };
}
