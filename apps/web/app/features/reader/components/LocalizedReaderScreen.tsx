import { useLingui } from '@lingui/react/macro';
import { ReaderScreen, type ReaderScreenProps } from '@app/reader/react';
import { readerScreenLabelsForLocale } from '../reader-labels.js';

/**
 * The web reader mount: resolves the reader package's label seam from the
 * active catalog and passes it down. `@app/reader` keeps its English defaults
 * for package tests and catalog-less hosts.
 */
export function LocalizedReaderScreen(props: ReaderScreenProps) {
  const { i18n } = useLingui();
  return <ReaderScreen {...props} labels={readerScreenLabelsForLocale(i18n)} />;
}
