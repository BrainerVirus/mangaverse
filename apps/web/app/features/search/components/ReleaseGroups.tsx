import { useRef, type ReactNode } from 'react';
import type { I18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { Chip, ChipGroup, GlassSurface } from '@app/design-system';
import type { MangaIdentity } from '@app/shared';
import { formatters } from '@/i18n/formatters';
import { useReleasePosition } from '../hooks/use-release-position.js';
import type { ReleaseGroup, ReleaseSpan } from '../release-groups.js';

function spanLabel(span: ReleaseSpan, i18n: I18n): string {
  switch (span.kind) {
    case 'hour':
      return i18n._(msg({ id: 'discover.released.hour', message: 'Last hour' }));
    case 'today':
      return i18n._(msg({ id: 'history.day.today', message: 'Today' }));
    case 'yesterday':
      return i18n._(msg({ id: 'history.day.yesterday', message: 'Yesterday' }));
    case 'lastWeek':
      return i18n._(msg({ id: 'discover.released.lastWeek', message: 'Last week' }));
    case 'undated':
      return i18n._(msg({ id: 'discover.released.undated', message: 'No date' }));
    case 'weekday':
      return formatters().weekday.format(span.at);
    case 'month':
      return formatters().month.format(span.at);
    case 'year':
      return formatters().year.format(span.at);
  }
}

/**
 * The new-chapters list under the time each chapter came out, with a row of those times to jump
 * between them. The row stays in reach under the floating title and follows the list.
 */
export function ReleaseGroups({
  groups,
  label,
  children,
}: {
  readonly groups: readonly ReleaseGroup[];
  readonly label: string;
  /** One group's grid, given its titles and the grid's name. */
  readonly children: (titles: readonly MangaIdentity[], name: string) => ReactNode;
}) {
  const { t, i18n } = useLingui();
  const root = useRef<HTMLDivElement>(null);
  const [current, jump] = useReleasePosition(
    root,
    groups.map((group) => group.key),
  );
  return (
    <div ref={root} className="flex flex-col gap-6">
      {groups.length < 2 ? null : (
        <div className="sticky top-16 z-20 flex tablet:top-17">
          <GlassSurface level="regular" plate className="min-w-0 max-w-full">
            <div className="flex min-w-0 p-1">
              <ChipGroup
                label={t({
                  id: 'discover.released.jump',
                  comment:
                    'Names a row of times (Last hour, Today, Yesterday…) that jump down the list.',
                  message: 'Jump to a time',
                })}
                selection="single"
                layout="scroll"
                value={current}
                onValueChange={jump}
              >
                {groups.map((group) => (
                  <Chip
                    key={group.key}
                    value={group.key}
                    // The row only reports a change; pressing the chosen time goes back to its start.
                    onClick={() => {
                      if (group.key === current) jump(group.key);
                    }}
                  >
                    {spanLabel(group.span, i18n)}
                  </Chip>
                ))}
              </ChipGroup>
            </div>
          </GlassSurface>
        </div>
      )}
      {groups.map((group) => {
        const time = spanLabel(group.span, i18n);
        return (
          <section
            key={group.key}
            data-release-group={group.key}
            className="flex scroll-mt-14 flex-col gap-3"
          >
            <h2 className="type-shelf">{time}</h2>
            {children(group.titles, `${label}: ${time}`)}
          </section>
        );
      })}
    </div>
  );
}
