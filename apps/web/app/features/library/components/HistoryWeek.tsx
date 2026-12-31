import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { RollingText } from '@app/design-system';
import { activeLocale } from '@/i18n/runtime';
import type { ReadingHistoryWeekDay } from '../reading-history.js';

const BAR = { width: 20, step: 34, height: 80, least: 3 } as const;

/** A civil date key names a day in no zone, so it is read and written as UTC. */
function weekdayLabel(key: string, weekday: 'short' | 'long'): string {
  return new Intl.DateTimeFormat(activeLocale(), { weekday, timeZone: 'UTC' }).format(
    new Date(`${key}T00:00:00Z`),
  );
}

/** The last seven days beside the list on a wide screen: one bar per day, today filled. */
export function HistoryWeek({ days }: { readonly days: readonly ReadingHistoryWeekDay[] }) {
  const { t } = useLingui();
  const most = Math.max(1, ...days.map((day) => day.chapters));
  const chaptersRead = days.reduce((sum, day) => sum + day.chapters, 0);
  const title = t({ id: 'history.week.title', message: 'Last 7 days' });
  return (
    <aside aria-label={title} className="flex flex-col gap-3 surface-wide">
      <h2 className="type-heading">{title}</h2>
      <svg aria-hidden viewBox={`0 0 ${BAR.step * days.length} ${BAR.height + 20}`}>
        {days.map((day, index) => {
          const height = Math.max(BAR.least, (day.chapters / most) * BAR.height);
          const today = index === days.length - 1;
          return (
            <g key={day.key} transform={`translate(${index * BAR.step} 0)`}>
              <rect
                x={(BAR.step - BAR.width) / 2}
                y={BAR.height - height}
                width={BAR.width}
                height={height}
                rx={2}
                className={today ? 'fill-primary' : 'fill-muted-foreground'}
              />
              <text
                x={BAR.step / 2}
                y={BAR.height + 16}
                textAnchor="middle"
                className="fill-muted-foreground type-meta"
              >
                {weekdayLabel(day.key, 'short')}
              </text>
            </g>
          );
        })}
      </svg>
      <ul className="sr-only">
        {days.map((day) => {
          const weekday = weekdayLabel(day.key, 'long');
          return (
            <li key={day.key}>
              {t({
                id: 'history.week.day',
                comment: 'For screen readers: a weekday and how many chapters were read on it.',
                message: plural(day.chapters, {
                  one: `${weekday}: # chapter`,
                  other: `${weekday}: # chapters`,
                }),
              })}
            </li>
          );
        })}
      </ul>
      <p className="type-meta tabular-nums text-muted-foreground">
        <RollingText
          text={t({
            id: 'activity.recap.countChapters',
            message: plural(chaptersRead, { one: '# chapter read', other: '# chapters read' }),
          })}
        />
      </p>
    </aside>
  );
}
