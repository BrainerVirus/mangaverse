/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LocaleScope } from '@/i18n/LocaleScope';
import { activateLocale } from '@/i18n/runtime';
import type { ReadingRecapPeriod, ReadingRecapStats } from '@app/shared';
import { ActivityPage, type ActivityPageProps } from './ActivityPage.js';

function stats(overrides: Partial<ReadingRecapStats> = {}): ReadingRecapStats {
  return {
    period: 'week',
    timeZone: 'UTC',
    start: '2026-12-14T00:00:00.000Z',
    end: '2026-12-21T00:00:00.000Z',
    chaptersRead: 3,
    seriesRead: 2,
    newTitles: 1,
    ...overrides,
  };
}

function setup(overrides: Partial<ActivityPageProps> = {}) {
  const props: ActivityPageProps = {
    enabled: false,
    settingsLoading: false,
    settingsError: false,
    onSetEnabled: vi.fn<(enabled: boolean) => void>(),
    toggling: false,
    period: 'week',
    onPeriodChange: vi.fn<(period: ReadingRecapPeriod) => void>(),
    recap: undefined,
    recapStatus: 'idle',
    onBack: vi.fn<() => void>(),
    ...overrides,
  };
  const utils = render(
    <LocaleScope>
      <ActivityPage {...props} />
    </LocaleScope>,
  );
  return { ...utils, props };
}

afterEach(async () => {
  cleanup();
  await activateLocale('en');
});

describe('ActivityPage opt-in', () => {
  it('explains the private local recap before any stats and enables it on demand', async () => {
    const user = userEvent.setup();
    const { props } = setup();

    expect(screen.getByRole('heading', { level: 1, name: 'Activity' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Turn on your reading recap' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Your recap uses only your local reading history and stays on this device. Nothing is sent anywhere.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Chapters read')).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'Recap period' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Enable recap' }));
    expect(props.onSetEnabled).toHaveBeenCalledWith(true);

    await user.click(screen.getByRole('button', { name: 'Library' }));
    expect(props.onBack).toHaveBeenCalledTimes(1);
  });

  it('disables the toggle buttons while the opt-in write is pending', () => {
    setup({ toggling: true });
    expect(screen.getByRole('button', { name: 'Enable recap' })).toBeDisabled();
  });
});

describe('ActivityPage recap card', () => {
  it('shows the three stats, local note and themed semantic-token card with no duration', async () => {
    const user = userEvent.setup();
    const { props } = setup({
      enabled: true,
      recap: stats(),
      recapStatus: 'ready',
    });

    const period = screen.getByRole('radiogroup', { name: 'Recap period' });
    expect(within(period).getByRole('radio', { name: 'This week' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(within(period).getByRole('radio', { name: 'This month' })).toBeInTheDocument();
    await user.click(within(period).getByRole('radio', { name: 'This month' }));
    expect(props.onPeriodChange).toHaveBeenCalledWith('month');

    expect(
      screen.getByRole('heading', { level: 2, name: 'This week in reading' }),
    ).toBeInTheDocument();
    const terms = screen.getAllByRole('term');
    expect(terms.map((term) => term.textContent)).toEqual([
      'Chapters read',
      'Series read',
      'New titles',
    ]);
    const definitions = screen.getAllByRole('definition');
    // What a screen reader is given: the rolling digits beside it are only drawn.
    expect(
      definitions.map((definition) => definition.querySelector('.sr-only')?.textContent),
    ).toEqual(['3', '2', '1']);
    expect(screen.getByText('Local only')).toBeInTheDocument();
    expect(screen.getByText('Reading recap')).toBeInTheDocument();
    expect(
      screen.getByText('Counted from your local reading history. Stays on this device.'),
    ).toBeInTheDocument();
    expect(screen.getByText('3 chapters read')).toBeInTheDocument();
    expect(screen.getByText('2 series read')).toBeInTheDocument();
    expect(screen.getByText('1 new title')).toBeInTheDocument();

    const card = screen
      .getByRole('heading', { name: 'This week in reading' })
      .closest('div[class*="rounded-box"]');
    expect(card).not.toBeNull();
    expect(card?.className).toContain('bg-card');
    expect(card?.className).toContain('border-edge');
    expect(card?.className).toContain('rounded-box');
    expect(card?.className).toContain('shadow-sm');
    const strip = card?.querySelector('.texture-hero');
    expect(strip).not.toBeNull();
    expect(strip).toHaveAttribute('aria-hidden', 'true');

    const rawColor =
      /^(?:bg|text|border|ring)-(?:\[?#|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone|white|black)(?:-|\[|\/|$)/;
    for (const element of card?.querySelectorAll('[class]') ?? []) {
      for (const token of element.classList) {
        expect(token).not.toMatch(rawColor);
      }
    }

    expect(document.body.textContent ?? '').not.toMatch(
      /\b(duration|minutes?|hours?|time spent)\b/i,
    );

    await user.click(screen.getByRole('button', { name: 'Turn off recap' }));
    expect(props.onSetEnabled).toHaveBeenCalledWith(false);
  });

  it('uses singular plural branches for one-item stats', () => {
    setup({
      enabled: true,
      recap: stats({ chaptersRead: 1, seriesRead: 1, newTitles: 1 }),
      recapStatus: 'ready',
    });
    expect(screen.getByText('1 chapter read')).toBeInTheDocument();
    expect(screen.getByText('1 series read')).toBeInTheDocument();
    expect(screen.getByText('1 new title')).toBeInTheDocument();
  });
});

describe('ActivityPage states', () => {
  it('shows a friendly empty state for the week and month while keeping the period switch', async () => {
    const user = userEvent.setup();
    const onPeriodChange = vi.fn<(period: ReadingRecapPeriod) => void>();
    const { rerender } = setup({
      enabled: true,
      recap: stats({ chaptersRead: 0, seriesRead: 0, newTitles: 0 }),
      recapStatus: 'ready',
      onPeriodChange,
    });

    expect(
      screen.getByRole('heading', { level: 2, name: 'Nothing read this week yet' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Open a chapter and your recap will start filling in here.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Chapters read')).toBeNull();
    expect(screen.getByRole('button', { name: 'Turn off recap' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'This month' }));
    expect(onPeriodChange).toHaveBeenCalledWith('month');

    const props: ActivityPageProps = {
      enabled: true,
      settingsLoading: false,
      settingsError: false,
      onSetEnabled: vi.fn<(enabled: boolean) => void>(),
      toggling: false,
      period: 'month',
      onPeriodChange,
      recap: stats({
        period: 'month',
        chaptersRead: 0,
        seriesRead: 0,
        newTitles: 0,
      }),
      recapStatus: 'ready',
      onBack: vi.fn<() => void>(),
    };
    rerender(
      <LocaleScope>
        <ActivityPage {...props} />
      </LocaleScope>,
    );
    expect(
      screen.getByRole('heading', { level: 2, name: 'Nothing read this month yet' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'This month' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('shows a loading skeleton for settings and for stats', () => {
    const { unmount } = setup({ settingsLoading: true });
    expect(screen.queryByText('Turn on your reading recap')).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'Recap period' })).toBeNull();
    expect(document.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    unmount();

    setup({ enabled: true, recap: undefined, recapStatus: 'loading' });
    expect(screen.getByRole('radiogroup', { name: 'Recap period' })).toBeInTheDocument();
    expect(screen.getByText('Loading activity…')).toHaveClass('sr-only');
    const busy = document.querySelector('[aria-busy="true"]');
    expect(busy).not.toBeNull();
    expect(busy?.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    expect(screen.queryByText('Chapters read')).toBeNull();
  });

  it('shows settings and stats errors with retry actions', async () => {
    const user = userEvent.setup();
    const onRetrySettings = vi.fn<() => void>();
    const { unmount } = setup({
      settingsError: true,
      onRetrySettings,
    });
    expect(screen.getByText('Could not load Activity settings')).toBeInTheDocument();
    expect(
      screen.getByText('Local settings failed to load. Try again in a moment.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetrySettings).toHaveBeenCalledTimes(1);
    unmount();

    const onRetryRecap = vi.fn<() => void>();
    setup({
      enabled: true,
      recapStatus: 'error',
      onRetryRecap,
    });
    expect(screen.getByText('Could not load your activity')).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Recap period' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Turn off recap' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryRecap).toHaveBeenCalledTimes(1);
  });

  it('links to Reading history when onOpenHistory is provided', async () => {
    const user = userEvent.setup();
    const onOpenHistory = vi.fn<() => void>();
    setup({ onOpenHistory });
    await user.click(screen.getByRole('button', { name: 'History' }));
    expect(onOpenHistory).toHaveBeenCalledTimes(1);
  });
});

describe('ActivityPage Spanish probe', () => {
  it('renders the activ* strings from the Spanish catalog', async () => {
    await act(async () => {
      await activateLocale('es');
    });
    setup({
      enabled: true,
      recap: stats({ chaptersRead: 1, seriesRead: 1, newTitles: 1 }),
      recapStatus: 'ready',
    });

    expect(screen.getByRole('heading', { level: 1, name: 'Actividad' })).toBeInTheDocument();
    expect(
      screen.getByText('Un resumen privado de lo que has estado leyendo.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Biblioteca' })).toBeInTheDocument();
    const period = screen.getByRole('radiogroup', { name: 'Periodo del resumen' });
    expect(within(period).getByRole('radio', { name: 'Esta semana' })).toBeInTheDocument();
    expect(within(period).getByRole('radio', { name: 'Este mes' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Esta semana en lectura' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Capítulos leídos')).toBeInTheDocument();
    expect(screen.getByText('Series leídas')).toBeInTheDocument();
    expect(screen.getByText('Títulos nuevos')).toBeInTheDocument();
    expect(screen.getByText('Solo local')).toBeInTheDocument();
    expect(screen.getByText('Resumen de lectura')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Desactivar resumen' })).toBeInTheDocument();
    expect(screen.getByText('1 capítulo leído')).toBeInTheDocument();
    expect(screen.getByText('1 serie leída')).toBeInTheDocument();
    expect(screen.getByText('1 título nuevo')).toBeInTheDocument();
  });
});
