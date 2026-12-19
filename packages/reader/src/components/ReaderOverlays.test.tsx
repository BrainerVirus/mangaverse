// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { defaultKeyboardShortcuts, getDefaultReaderSettings } from '@app/shared';

vi.mock('@app/design-system/motion', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@app/design-system/motion')),
  useReducedMotion: () => true,
  useGsapContext: () => {},
}));

import { ReaderOverlays } from './ReaderOverlays.js';

afterEach(cleanup);

function overlays(overrides: Partial<ComponentProps<typeof ReaderOverlays>> = {}) {
  const props: ComponentProps<typeof ReaderOverlays> = {
    chapterTitle: 'Ch. 12',
    seriesTitle: 'Inkbound Ronin',
    sourceName: 'MangaDex',
    currentPage: 3,
    totalPages: 28,
    visible: true,
    phoneLayout: false,
    mode: 'single',
    settingsOpen: false,
    settings: getDefaultReaderSettings(),
    globalSettings: undefined,
    moreSettingsLink: null,
    status: null,
    chapterEndOpen: false,
    chapterActionsOpen: false,
    shortcutsOpen: false,
    diagnostics: undefined,
    settingsButtonRef: { current: null },
    onClose: () => {},
    onPageChange: () => {},
    renderPagePreview: () => null,
    onModeChange: () => {},
    onOpenSettings: () => {},
    onOpenChapterActions: () => {},
    onToggleFullscreen: () => {},
    shortcuts: defaultKeyboardShortcuts('ltr', 'default'),
    onCloseSettings: () => {},
    onShortcutsOpenChange: () => {},
    onOpenShortcuts: () => {},
    onChangeSettings: undefined,
    onResetTitleSettings: undefined,
    onClearDiagnostics: () => {},
    onChapterEndOpenChange: () => {},
    onChapterActionsOpenChange: () => {},
    onNextChapter: undefined,
    onPreviousChapter: undefined,
    onMarkRead: undefined,
    onMarkPreviousRead: undefined,
    ...overrides,
  };
  return <ReaderOverlays {...props} />;
}

describe('ReaderOverlays (Split Plates)', () => {
  it('Given a phone with the chrome showing, Then the floating round exit stays, as the band has no title bar', () => {
    render(overlays({ phoneLayout: true }));

    expect(screen.getByTestId('reader-exit')).toBeInTheDocument();
    expect(within(screen.getByTestId('reader-exit')).getByRole('button')).toHaveAccessibleName(
      'Close reader',
    );
  });

  it('Given md+ with the chrome showing, Then the title control is the way out and the round exit is gone', () => {
    const { rerender } = render(overlays());

    expect(screen.queryByTestId('reader-exit')).toBeNull();
    expect(screen.getByRole('button', { description: 'Closes the reader' })).toBeInTheDocument();

    rerender(overlays({ visible: false }));
    expect(screen.getByTestId('reader-exit')).toBeInTheDocument();
  });

  it('Given a status over the phone chrome, Then the always-mounted live region keeps the pill above the band', () => {
    const { rerender } = render(overlays({ phoneLayout: true }));
    const live = screen.getByTestId('reader-status');
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(live).toBeEmptyDOMElement();

    rerender(overlays({ phoneLayout: true, status: { id: 1, message: 'Saved', tone: 'info' } }));
    expect(screen.getByTestId('reader-status')).toBe(live);
    expect(live).toHaveClass('bottom-32');
    expect(within(live).getByTestId('reader-status-pill')).toHaveTextContent('Saved');
  });

  it('Given the phone More dialog, When a view is picked, Then the dialog closes and the mode changes', async () => {
    const user = userEvent.setup();
    const onModeChange = vi.fn<(mode: string) => void>();
    const onChapterActionsOpenChange = vi.fn<(open: boolean) => void>();
    render(
      overlays({
        phoneLayout: true,
        chapterActionsOpen: true,
        onModeChange,
        onChapterActionsOpenChange,
      }),
    );

    const dialog = screen.getByRole('dialog', { name: 'Chapter actions' });
    const view = within(dialog).getByRole('group', { name: 'View' });
    // The same flat stage toggle as the bar, labels always shown.
    expect(within(view).getByRole('button', { name: 'Single' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(view).getByText('Strip')).not.toHaveClass('hidden');
    await user.click(within(view).getByRole('button', { name: 'Strip' }));
    expect(onChapterActionsOpenChange).toHaveBeenCalledWith(false);
    expect(onModeChange).toHaveBeenCalledWith('scroll');
  });

  it('Given the chapter actions, Then progress rows carry icons, no Cancel remains and every target is stage-toned', () => {
    render(
      overlays({
        chapterActionsOpen: true,
        phoneLayout: true,
        onMarkRead: () => {},
        onMarkPreviousRead: () => {},
      }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Chapter actions' });
    expect(within(dialog).queryByRole('button', { name: 'Cancel' })).toBeNull();
    for (const name of [
      'Mark chapter read',
      'Mark chapter unread',
      'Mark previous chapters read',
    ]) {
      const row = within(dialog).getByRole('button', { name });
      expect(row.querySelector('svg')).not.toBeNull();
      expect(row).toHaveClass('min-h-12', 'text-stage-foreground');
    }
    expect(within(dialog).getByRole('button', { name: 'Next page' })).toHaveClass('min-h-17');
    expect(dialog.className + dialog.innerHTML).not.toMatch(/bg-primary|border-ink|bg-background/);
  });

  it('Given the end of a chapter with a next one, Then a white primary leads two outlined actions', () => {
    render(
      overlays({
        chapterEndOpen: true,
        onNextChapter: () => {},
        onMarkRead: () => {},
      }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Chapter complete' });
    expect(within(dialog).getByRole('button', { name: 'Read next chapter' })).toHaveClass(
      'bg-stage-selected',
      'h-11',
      'w-full',
    );
    for (const name of ['Back to chapter', 'Mark read & close']) {
      expect(within(dialog).getByRole('button', { name })).toHaveClass('border', 'h-11');
    }
    expect(within(dialog).queryByTestId('reader-caught-up-seal')).toBeNull();
  });

  it('Given the end of the last chapter, Then the caught-up state shows a seal and no primary', () => {
    render(overlays({ chapterEndOpen: true }));
    const dialog = screen.getByRole('dialog', { name: 'Chapter complete' });
    expect(within(dialog).getByTestId('reader-caught-up-seal')).toBeInTheDocument();
    expect(within(dialog).getByText('You’re caught up')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Read next chapter' })).toBeNull();
  });
});
