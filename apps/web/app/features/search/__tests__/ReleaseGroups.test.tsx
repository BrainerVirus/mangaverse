import { I18nProvider } from '@lingui/react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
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
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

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
    // The chosen time goes back to its start too.
    fireEvent.click(within(chips).getByRole('radio', { name: 'Yesterday' }));
    expect(jumped).toHaveLength(2);
  });

  it('keeps the pressed time chosen while the list moves there, until the reader moves the page', () => {
    let report: IntersectionObserverCallback = () => undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          report = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    Element.prototype.scrollIntoView = () => undefined;
    const groups = groupByRelease([title('Fresh', 0.5), title('Noon', 3)], NOW)!;
    render(
      <I18nProvider i18n={i18n}>
        <main>
          <ReleaseGroups groups={groups} label="New">
            {(titles, name) => <p>{`${name} ${titles.length}`}</p>}
          </ReleaseGroups>
        </main>
      </I18nProvider>,
    );
    const chip = (name: string) => screen.getByRole('radio', { name });
    const show = (name: string, isIntersecting: boolean) =>
      act(() =>
        report(
          [
            { target: screen.getByRole('heading', { name }).closest('section'), isIntersecting },
          ] as unknown as IntersectionObserverEntry[],
          undefined as never,
        ),
      );
    fireEvent.click(chip('Today'));
    show('Last hour', true);
    expect(chip('Today').getAttribute('aria-checked')).toBe('true');
    fireEvent.wheel(screen.getByRole('main'));
    show('Last hour', true);
    expect(chip('Last hour').getAttribute('aria-checked')).toBe('true');
    show('Last hour', false);
    show('Today', true);
    expect(chip('Today').getAttribute('aria-checked')).toBe('true');
  });
});
