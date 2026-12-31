import { Badge } from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { Check, Globe, Monitor, ShieldCheck, TriangleAlert } from '@app/design-system/icons';
import type { ReactNode } from 'react';

import type { StoreSource } from '../model/store-source.js';
import { useShopCopy } from './shop/use-shop-copy.js';

interface SourceBadgesProps {
  readonly source: StoreSource;
  /** Its publisher's signature was checked and MangaVerse vouches for it. */
  readonly verified?: boolean;
  /** Only the one that matters most, for a list row. */
  readonly single?: boolean;
}

/** How the source is on this device. One that can just be installed has none. */
function useStateBadge(source: StoreSource): ReactNode {
  const { t } = useLingui();
  const copy = useShopCopy(source);
  if (source.notRespondingSince !== null) {
    return (
      <Badge
        key="state"
        as="span"
        size="meta"
        variant="destructive"
        icon={<TriangleAlert aria-hidden="true" />}
      >
        {copy.sign}
      </Badge>
    );
  }
  if (copy.sign !== null) {
    const Icon = source.state.kind === 'desktop-only' ? Monitor : TriangleAlert;
    return (
      <Badge key="state" as="span" size="meta" variant="caution" icon={<Icon aria-hidden="true" />}>
        {copy.sign}
      </Badge>
    );
  }
  if (source.state.kind === 'update') {
    return (
      <Badge key="state" as="span" size="meta">
        {t({
          id: 'store.badge.update',
          comment: 'A noun on a small badge: this source has an update.',
          message: 'Update',
        })}
      </Badge>
    );
  }
  return source.installedVersion === null ? null : (
    <Badge key="state" as="span" size="meta" variant="success" icon={<Check aria-hidden="true" />}>
      {copy.install}
    </Badge>
  );
}

/** What is special about a source, in small badges. */
export function SourceBadges({ source, verified = false, single = false }: SourceBadgesProps) {
  const { t } = useLingui();
  const copy = useShopCopy(source);
  const state = useStateBadge(source);
  const badges = [
    verified ? (
      <Badge
        key="verified"
        as="span"
        size="meta"
        variant="success"
        icon={<ShieldCheck aria-hidden="true" />}
      >
        {t({ id: 'store.badge.verified', message: 'Verified publisher' })}
      </Badge>
    ) : null,
    source.draft ? (
      <Badge key="draft" as="span" size="meta" variant="secondary">
        {t({ id: 'store.shop.plaque.draft', message: 'Draft' })}
      </Badge>
    ) : null,
    state,
    source.adult && source.origin !== 'bundled' ? (
      <Badge key="adult" as="span" size="meta" variant="secondary">
        +18
      </Badge>
    ) : null,
    source.isNew ? (
      <Badge key="new" as="span" size="meta" variant="soft">
        {t({ id: 'store.details.new', message: 'New' })}
      </Badge>
    ) : null,
    copy.platform !== null ? (
      <Badge
        key="platform"
        as="span"
        size="meta"
        variant="secondary"
        icon={<Globe aria-hidden="true" />}
      >
        {copy.platform}
      </Badge>
    ) : null,
  ].filter((badge) => badge !== null);
  return single ? badges[0] : badges;
}
