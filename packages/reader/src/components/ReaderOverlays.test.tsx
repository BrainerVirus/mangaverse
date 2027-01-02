// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
    renderPageThumbnail: () => null,
    chapterLanguage: undefined,
    onOpenChapters: undefined,
    chaptersButtonRef: { current: null },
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
  it('Given a phone toggling chrome visibility, Then the persistent top-left back pill morphs pill <-> round without duplicating title or close in the deck', () => {
    const { rerender } = render(overlays({ phoneLayout: true, chapterLanguage: 'es' }));
    const expanded = within(screen.getByTestId('reader-exit')).getByRole('button', {
      description: 'Closes the reader',
    });
    expect(expanded).toHaveAttribute('data-variant', 'pill');
    expect(expanded).toHaveTextContent('Inkbound RoninCh. 12');
    // Floating glass stays on phones (no top plate) and no duplicate title or close button in the deck.
    expect(expanded.closest('[data-glass-tier]')).not.toBeNull();
    expect(screen.queryByTestId('reader-deck-title')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close reader' })).toBeNull();
    expect(screen.getByTestId('reader-deck-language')).toHaveTextContent('es');

    rerender(overlays({ phoneLayout: true, visible: false, chapterLanguage: 'es' }));
    const collapsed = within(screen.getByTestId('reader-exit')).getByRole('button', {
      name: 'Close reader',
    });
    expect(collapsed).toBe(expanded);
    expect(collapsed).toHaveAttribute('data-variant', 'round');
  });

  it('Given md+ toggling chrome visibility, Then the single persistent back pill precedes the toolbar in DOM order and morphs in place without remounting or duplicating', () => {
    const { rerender } = render(overlays());

    const exitWrapper = screen.getByTestId('reader-exit');
    const toolbar = screen.getByRole('toolbar', { name: 'Reader controls' });
    // Visually top-left Back/Title comes before the toolbar in keyboard Tab order (WCAG 2.4.3).
    expect(
      exitWrapper.compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);

    const expanded = screen.getByRole('button', { description: 'Closes the reader' });
    expect(screen.getAllByRole('button', { description: 'Closes the reader' })).toHaveLength(1);
    expect(expanded).toHaveAttribute('data-variant', 'pill');
    expect(expanded.closest('[data-testid="reader-exit"]')).not.toBeNull();
    expect(expanded.closest('[data-glass-tier]')).toBeNull();
    // Decorative middot separators are hidden from assistive tech.
    const separators = [...expanded.querySelectorAll('span')].filter(
      (span) => span.textContent === '·',
    );
    expect(separators.length).toBeGreaterThan(0);
    for (const sep of separators) {
      expect(sep).toHaveAttribute('aria-hidden', 'true');
    }

    rerender(overlays({ visible: false }));
    const collapsed = within(screen.getByTestId('reader-exit')).getByRole('button', {
      name: 'Close reader',
    });
    expect(collapsed).toBe(expanded);
    expect(collapsed).toHaveAttribute('data-variant', 'round');
    expect(collapsed.closest('[data-glass-tier]')).not.toBeNull();
  });

  it('Given a status over the phone chrome, Then the always-mounted live region keeps the pill above the band', () => {
    const { rerender } = render(overlays({ phoneLayout: true }));
    const live = screen.getByTestId('reader-status');
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(live).toBeEmptyDOMElement();

    rerender(overlays({ phoneLayout: true, status: { id: 1, message: 'Saved', tone: 'info' } }));
    expect(screen.getByTestId('reader-status')).toBe(live);
    expect(live).toHaveClass('bottom-56');
    expect(within(live).getByTestId('reader-status-pill')).toHaveTextContent('Saved');
  });

  it('Given a phone, When settings open, Then they show at once on the reader surface, with no tap zone step', async () => {
    const user = userEvent.setup();
    const onMarkRead = vi.fn<(completed: boolean) => void>();
    const onCloseSettings = vi.fn<() => void>();
    render(
      overlays({
        settingsOpen: true,
        phoneLayout: true,
        onCloseSettings,
        onMarkRead,
        onMarkPreviousRead: () => {},
      }),
    );
    expect(screen.queryByRole('dialog', { name: 'View' })).toBeNull();
    const sheet = within(screen.getByRole('dialog', { name: 'Reader settings' }));
    await waitFor(() => expect(sheet.getByRole('radio', { name: 'This title' })).toHaveFocus());
    expect(document.querySelector('[data-sheet-surface="reader"]')).not.toBeNull();
    // Every action has one place.
    expect(sheet.queryByRole('button', { name: 'Show tap zones' })).toBeNull();
    expect(sheet.getByRole('button', { name: 'Maximize' })).toHaveClass('min-h-12');
    for (const name of [
      'Mark chapter read',
      'Mark chapter unread',
      'Mark previous chapters read',
    ]) {
      const row = sheet.getByRole('button', { name });
      expect(row.querySelector('svg')).not.toBeNull();
      expect(row).toHaveClass('min-h-12', 'text-stage-foreground');
    }
    // Phones have no keys to hint at.
    expect(sheet.queryByTestId('reader-settings-keys')).toBeNull();
    await user.click(sheet.getByRole('button', { name: 'Mark chapter read' }));
    expect(onMarkRead).toHaveBeenCalledWith(true);
    expect(onCloseSettings).toHaveBeenCalledTimes(1);
  });

  it('Given nothing to do to the chapter, Then no More button opens an empty menu', () => {
    const { rerender } = render(overlays());
    expect(screen.queryByRole('button', { name: 'More reader controls' })).toBeNull();
    rerender(overlays({ onMarkRead: () => {} }));
    expect(screen.getByRole('button', { name: 'More reader controls' })).toBeInTheDocument();
  });

  it('Given Incognito controls, Then chrome shows the Incognito badge when active and chapter actions toggle it', async () => {
    const user = userEvent.setup();
    const onToggleIncognito = vi.fn<() => void>();
    const onChapterActionsOpenChange = vi.fn<(open: boolean) => void>();
    const { rerender } = render(
      overlays({
        chapterActionsOpen: true,
        incognito: false,
        onToggleIncognito,
        onChapterActionsOpenChange,
      }),
    );

    expect(screen.queryByTestId('reader-incognito-metadata')).toBeNull();
    const toggle = screen.getByTestId('reader-incognito-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    expect(onToggleIncognito).toHaveBeenCalledTimes(1);
    expect(onChapterActionsOpenChange).toHaveBeenCalledWith(false);

    rerender(
      overlays({
        chapterActionsOpen: true,
        incognito: true,
        onToggleIncognito,
        onChapterActionsOpenChange,
      }),
    );
    expect(screen.getByTestId('reader-incognito-metadata')).toHaveTextContent('Incognito');
    expect(screen.getByTestId('reader-incognito-toggle')).toHaveAttribute('aria-pressed', 'true');
  });

  it('Given the end of a chapter with a next one, Then the card shows the eyebrow, next title, meta, a white primary and two outlined actions', () => {
    render(
      overlays({
        chapterEndOpen: true,
        onNextChapter: () => {},
        onMarkRead: () => {},
        nextChapter: { title: 'Ch. 13 - The Next Door', pageCount: 37 },
      }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Ch. 13 - The Next Door' });
    expect(within(dialog).getByTestId('reader-end-eyebrow')).toHaveTextContent(
      'CHAPTER 12 COMPLETE',
    );
    expect(within(dialog).getByTestId('reader-end-eyebrow')).toHaveClass('type-stage-heading');
    expect(within(dialog).getByTestId('reader-next-chapter-title')).toHaveTextContent(
      'Ch. 13 - The Next Door',
    );
    expect(within(dialog).getByTestId('reader-next-chapter-title').parentElement).toHaveClass(
      'type-stage-title',
    );
    expect(within(dialog).getByTestId('reader-next-chapter-cover')).toHaveClass('h-17', 'w-12');
    expect(within(dialog).getByText('37 pages · read')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Read Ch. 13' })).toHaveClass(
      'bg-stage-selected',
      'h-11',
      'w-full',
    );
    for (const name of ['Back to chapter', 'Mark read & close']) {
      expect(within(dialog).getByRole('button', { name })).toHaveClass('border', 'h-11');
    }
    // No extra Previous chapter button and no Cancel remain.
    expect(within(dialog).queryByRole('button', { name: 'Previous chapter' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(within(dialog).queryByTestId('reader-caught-up-seal')).toBeNull();
  });

  it('Given the end of the last chapter, Then the caught-up state shows a seal and no primary', () => {
    render(overlays({ chapterEndOpen: true }));
    const dialog = screen.getByRole('dialog', { name: 'You’re caught up' });
    expect(within(dialog).getByTestId('reader-caught-up-seal')).toBeInTheDocument();
    expect(within(dialog).getByText('You’re caught up')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Read next chapter' })).toBeNull();
    expect(within(dialog).queryByTestId('reader-next-chapter-cover')).toBeNull();
  });

  it('Given the end-of-chapter dialog, When Mark read & close is pressed, Then it awaits mark-read before closing both the dialog and the reader', async () => {
    let resolveMarkRead!: (value: boolean) => void;
    const onMarkRead = vi.fn<(completed: boolean) => Promise<boolean>>(
      () =>
        new Promise<boolean>((resolve) => {
          resolveMarkRead = resolve;
        }),
    );
    const onClose = vi.fn<() => void>();
    const onChapterEndOpenChange = vi.fn<(open: boolean) => void>();

    render(
      overlays({
        chapterEndOpen: true,
        onMarkRead,
        onClose,
        onChapterEndOpenChange,
      }),
    );

    const button = screen.getByRole('button', { name: 'Mark read & close' });
    fireEvent.click(button);

    expect(onMarkRead).toHaveBeenCalledWith(true);
    expect(button).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
    expect(onChapterEndOpenChange).not.toHaveBeenCalled();

    resolveMarkRead(true);
    await vi.waitFor(() => {
      expect(onChapterEndOpenChange).toHaveBeenCalledWith(false);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('Given Mark read & close fails to save, Then the reader stays open so the error remains visible', async () => {
    const onMarkRead = vi.fn<(completed: boolean) => Promise<boolean>>(async () => false);
    const onClose = vi.fn<() => void>();
    const onChapterEndOpenChange = vi.fn<(open: boolean) => void>();

    render(
      overlays({
        chapterEndOpen: true,
        onMarkRead,
        onClose,
        onChapterEndOpenChange,
      }),
    );

    const button = screen.getByRole('button', { name: 'Mark read & close' });
    fireEvent.click(button);

    await vi.waitFor(() => expect(button).not.toBeDisabled());
    expect(onMarkRead).toHaveBeenCalledWith(true);
    expect(onChapterEndOpenChange).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Given the desktop chapter actions, Then nothing the bars already hold is repeated, progress rows are 48px, and diagnostics is collapsible', () => {
    render(
      overlays({
        chapterActionsOpen: true,
        onMarkRead: () => {},
        onMarkPreviousRead: () => {},
        diagnostics: {
          pageLoads: 0,
          pageFailures: 0,
          cacheHits: 0,
          cacheMisses: 0,
          lastLoadMs: 0,
          maxLoadMs: 0,
          totalLoadMs: 0,
          prefetchRuns: 0,
          prefetchPages: 0,
          prefetchFailures: 0,
          prefetchedBytes: 0,
          lastPrefetchMs: 0,
          totalPrefetchMs: 0,
          events: [],
        },
      }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Chapter actions' });
    for (const name of ['Single', 'Next page', 'Maximize', 'Cancel']) {
      expect(within(dialog).queryByRole('button', { name })).toBeNull();
    }
    for (const name of [
      'Mark chapter read',
      'Mark chapter unread',
      'Mark previous chapters read',
    ]) {
      expect(within(dialog).getByRole('button', { name })).toHaveClass('min-h-12');
    }
    const diagnostics = within(dialog).getByTestId('reader-diagnostics');
    expect(diagnostics.tagName).toBe('DETAILS');
    expect(within(diagnostics).getByTestId('reader-diagnostics-toggle').tagName).toBe('SUMMARY');
  });
});
