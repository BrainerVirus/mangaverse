import { useCallback } from 'react';

import { paintReaderPage } from './reader-page-color.js';

export function ReaderPageColor({ color }: { readonly color: string }) {
  const paint = useCallback(
    (node: HTMLElement | null) => (node === null ? undefined : paintReaderPage(color)),
    [color],
  );
  return <span ref={paint} hidden />;
}
