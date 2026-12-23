import { Alert, AlertDescription, AlertTitle } from '@app/design-system';

import type { StoreSource } from '../model/store-source.js';
import { useShopCopy } from './shop/use-shop-copy.js';
import { useSourceNotice } from './use-source-notice.js';

/** The notice of a source, set apart. Nothing for one that just works. */
export function SourceNotice({ source }: { readonly source: StoreSource }) {
  const copy = useShopCopy(source);
  const text = useSourceNotice(source);
  if (text === null) return null;
  return (
    <Alert density="compact">
      <AlertTitle>{copy.sign ?? copy.install}</AlertTitle>
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  );
}
