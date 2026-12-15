/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ContentSelectionNoMatchAlert } from '../ContentSelectionNoMatchAlert.js';
import { DownloadSelectionNotice } from '../DownloadSelectionNotice.js';

afterEach(() => cleanup());

describe('ContentSelectionNoMatchAlert', () => {
  it('lists available choices and the explicit save semantics for provider edits', () => {
    render(
      <ContentSelectionNoMatchAlert
        testId="no-match"
        context="provider"
        sources={[{ available: ['en', 'ja'] }]}
        onUseAvailable={() => {}}
      />,
    );
    const alert = screen.getByTestId('no-match');
    expect(alert).toHaveTextContent('No content matches your language selection');
    expect(alert).toHaveTextContent('This source offers: en, ja.');
    expect(alert).toHaveTextContent('Your other settings can still be saved.');
    expect(screen.getByRole('button', { name: 'Use available languages' })).toBeVisible();
  });

  it('warns without blocking at install and onboarding, naming each source', () => {
    const { rerender } = render(
      <ContentSelectionNoMatchAlert
        testId="install"
        context="install"
        sources={[{ available: ['en'] }]}
      />,
    );
    expect(screen.getByTestId('install')).toHaveTextContent('You can still install this source.');
    rerender(
      <ContentSelectionNoMatchAlert
        testId="onboarding"
        context="onboarding"
        sources={[{ label: 'MangaDex', available: ['en', 'ja'] }]}
      />,
    );
    expect(screen.getByTestId('onboarding')).toHaveTextContent('MangaDex offers: en, ja.');
    expect(screen.getByTestId('onboarding')).toHaveTextContent('You can continue setup.');
  });

  it('offers clearing the temporary search filter without touching saved settings', async () => {
    const user = userEvent.setup();
    const onClear = vi.fn<() => void>();
    render(
      <ContentSelectionNoMatchAlert
        testId="search"
        context="search-filter"
        temporaryFilter="haw"
        sources={[{ label: 'MangaDex', available: ['en', 'ja'] }]}
        onClearTemporaryFilter={onClear}
      />,
    );
    expect(screen.getByTestId('search')).toHaveTextContent(
      'The temporary filter haw applies only to this search',
    );
    expect(screen.getByTestId('search')).toHaveTextContent('MangaDex offers: en, ja.');
    await user.click(screen.getByRole('button', { name: 'Clear language filter' }));
    expect(onClear).toHaveBeenCalledOnce();
  });

  it('reports downloads kept outside the content selection with plural copy', () => {
    const { rerender } = render(<DownloadSelectionNotice count={1} />);
    expect(screen.getByTestId('download-selection-notice')).toHaveTextContent(
      '1 stored download is outside your current content languages',
    );
    rerender(<DownloadSelectionNotice count={3} />);
    expect(screen.getByTestId('download-selection-notice')).toHaveTextContent(
      '3 stored downloads are outside your current content languages',
    );
  });
});
