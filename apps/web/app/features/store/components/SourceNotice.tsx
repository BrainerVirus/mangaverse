import { Alert, AlertDescription } from '@app/design-system';
import { Monitor, TriangleAlert } from '@app/design-system/icons';

import type { StoreSource } from '../model/store-source.js';
import { useShopCopy } from './shop/use-shop-copy.js';
import { useSourceNotice } from './use-source-notice.js';

/** The notice of a source, set apart. Nothing for one that just works. */
export function SourceNotice({ source }: { readonly source: StoreSource }) {
  const copy = useShopCopy(source);
  const text = useSourceNotice(source);
  if (text === null) return null;
  const Icon = source.state.kind === 'desktop-only' ? Monitor : TriangleAlert;
  return (
    <Alert
      density="compact"
      variant={source.notRespondingSince === null ? 'default' : 'destructive'}
    >
      <Icon aria-hidden="true" />
      <AlertDescription>
        <strong className="font-semibold">{copy.sign ?? copy.install}.</strong> {text}
      </AlertDescription>
    </Alert>
  );
}
