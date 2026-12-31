import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { Badge } from '@app/design-system';
import { Download } from '@app/design-system/icons';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { OfflineSummary } from '@/features/downloads/offline-summary.js';

export interface OfflineBadgeProps {
  readonly summary: OfflineSummary | undefined;
  /** `span` inside a card's button or inline metadata; a block otherwise. */
  readonly as?: 'div' | 'span';
  /** `glyph` draws the icon alone, for the smallest covers. */
  readonly size?: 'default' | 'meta' | 'glyph';
  /** Over a cover: a solid fill, because the soft one lets the art through and its ink is lost. */
  readonly onArt?: boolean;
}

/**
 * The offline-confidence badge (proposal §2.4): complete titles read `Offline`, partially
 * downloaded titles read `3/12 offline`; no downloads or no local chapters render nothing.
 * Its accessible name spells out the chapter count, and the Download glyph never relies on
 * colour alone.
 */
export function OfflineBadge(props: OfflineBadgeProps) {
  return (
    <LocaleScope>
      <LocalizedOfflineBadge {...props} />
    </LocaleScope>
  );
}

function LocalizedOfflineBadge({
  summary,
  as = 'span',
  size = 'default',
  onArt = false,
}: OfflineBadgeProps) {
  const { t } = useLingui();
  if (summary === undefined || summary.state === 'none' || summary.state === 'unavailable') {
    return null;
  }
  const offlineChapters = summary.offlineChapters;
  const totalChapters = summary.totalChapters;
  const label =
    summary.state === 'complete'
      ? t({ id: 'mangaCard.offline', message: 'Offline' })
      : t({
          id: 'mangaCard.offlinePartial',
          comment: 'Offline chapter count over the title chapter total on a compact badge.',
          message: `${offlineChapters}/${totalChapters} offline`,
        });
  const accessibleLabel = t({
    id: 'quickLook.offline.progress',
    message: plural(totalChapters, {
      one: `${offlineChapters} of # chapter offline`,
      other: `${offlineChapters} of # chapters offline`,
    }),
  });
  return (
    <Badge
      as={as}
      variant={onArt ? 'secondary' : 'soft'}
      size={size}
      icon={<Download aria-hidden="true" />}
      title={accessibleLabel}
      aria-label={accessibleLabel}
    >
      {size === 'glyph' ? <span className="sr-only">{label}</span> : label}
    </Badge>
  );
}
