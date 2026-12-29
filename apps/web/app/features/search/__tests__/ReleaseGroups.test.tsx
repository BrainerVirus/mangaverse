import { I18nProvider } from '@lingui/react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MangaIdentity } from '@app/shared';
import { i18n } from '@/i18n/runtime';
import { ReleaseGroups } from '../components/ReleaseGroups.js';
import { groupByRelease } from '../release-groups.js';

const NOW = new Date(2026, 11, 29, 15).getTime();
const title = (id: string, hoursAgo: number) =>
  ({
    id,
    title: id,
    latestChapterAt: new Date(NOW - hoursAgo * 3_600_000).toISOString(),
  }) as unknown as MangaIdentity;

describe('ReleaseGroups', () => {
  afterEach(() => vi.restoreAllMocks());

  it('puts each title under its time, and a chip jumps to that time', () => {
    const jumped: Element[] = [];
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
      jumped.push(this);
    };
    const groups = groupByRelease(
      [title('Fresh', 0.5), title('Noon', 3), title('Older', 24)],
      NOW,
    )!;
    render(
      <I18nProvider i18n={i18n}>
        <ReleaseGroups groups={groups} label="New chapters titles">
          {(titles, name) => (
            <ul aria-label={name}>
              {titles.map((manga) => (
                <li key={manga.id}>{manga.title}</li>
              ))}
            </ul>
          )}
        </ReleaseGroups>
      </I18nProvider>,
    );
    expect(screen.getAllByRole('heading', { level: 2 }).map((node) => node.textContent)).toEqual([
      'Last hour',
      'Today',
      'Yesterday',
    ]);
    const yesterday = screen.getByRole('list', { name: 'New chapters titles: Yesterday' });
    expect(within(yesterday).getByText('Older')).toBeTruthy();
    const chips = screen.getByRole('radiogroup', { name: 'Jump to a time' });
    fireEvent.click(within(chips).getByRole('radio', { name: 'Yesterday' }));
    expect(jumped).toEqual([yesterday.closest('section')]);
  });
});
