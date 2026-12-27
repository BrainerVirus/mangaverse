// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chromeShow } from '@app/design-system/motion';
import { ReaderChrome } from './index.js';
import {
  READER_CHROME_INSETS,
  READER_PHONE_CHROME_INSETS,
  resolveReaderChromeInsets,
} from '../core/page-fit.js';

const motion = vi.hoisted(() => ({ reduced: false }));

vi.mock('@app/design-system/motion', async () => {
  const actual = await vi.importActual('@app/design-system/motion');
  return {
    ...actual,
    useReducedMotion: () => motion.reduced,
    chromeShow: vi.fn<(...args: unknown[]) => unknown>(),
    chromeHide: vi.fn<(...args: unknown[]) => unknown>(),
  };
});

vi.mock('@gsap/react', () => ({
  useGSAP: vi.fn<(callback: () => void, config?: { scope?: { current?: unknown } }) => () => void>(
    (callback, config) => {
      if (config?.scope?.current) {
        callback();
      }
      return () => {};
    },
  ),
}));

describe('ReaderChrome', () => {
  it('removes hidden chrome from keyboard interaction', () => {
    const { container } = render(<ReaderChrome visible={false} currentPage={1} totalPages={3} />);
    expect(container.querySelector('[role="toolbar"]')).toHaveAttribute('inert');
  });

  it('Given hidden chrome, Then a quiet aria-hidden page count stays without a duplicate when shown', () => {
    const { rerender, container } = render(
      <ReaderChrome visible={false} currentPage={3} totalPages={20} />,
    );
    const count = container.querySelector('[data-testid="reader-hidden-page-count"]');
    expect(count).toHaveTextContent('3 / 20');
    expect(count).toHaveAttribute('aria-hidden', 'true');
    rerender(<ReaderChrome visible={true} currentPage={3} totalPages={20} />);
    expect(container.querySelector('[data-testid="reader-hidden-page-count"]')).toBeNull();
    rerender(
      <ReaderChrome visible={false} currentPage={3} totalPages={20} showPageNumber={false} />,
    );
    expect(container.querySelector('[data-testid="reader-hidden-page-count"]')).toBeNull();
  });
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('Given the desktop title bar, When the chrome renders, Then it starts below the strip, not at the window edge', () => {
    const { container } = render(<ReaderChrome visible={true} currentPage={1} totalPages={3} />);
    const toolbar = container.querySelector('[role="toolbar"]');
    // `below-title-bar` is `top: var(--title-bar-height)`: 28/32px under the strip, 0 on the web and in fullscreen.
    expect(toolbar?.className).toContain('below-title-bar');
    expect(toolbar?.className).not.toMatch(/(^|\s)(top-|inset-0|inset-y-)/);
  });

  it('Given a way out, When the chrome renders, Then the title is a plain bar control with series over chapter, page and source', async () => {
    const onClose = vi.fn<() => void>();
    const { container } = render(
      <ReaderChrome
        visible={true}
        seriesTitle="Kuro no Shoukanshi"
        chapterTitle="Ch. 1 - The Summoner"
        sourceName="MangaDex"
        currentPage={3}
        totalPages={28}
        onClose={onClose}
      />,
    );
    const back = screen.getByRole('button', { description: 'Closes the reader' });
    // Named by its visible text (WCAG 2.5.3): the series, then the metadata line.
    expect(back).toHaveAccessibleName('Kuro no Shoukanshi Ch. 1 · 3 / 28 · MangaDex');
    expect(back).toHaveAttribute('data-reader-title');
    // A plain control on the bar's plate: no glass of its own, no bordered chip or badge.
    expect(back.closest('[data-glass-tier]')).toBeNull();
    expect(back.querySelector('[data-glass-tier], [data-slot="badge"]')).toBeNull();
    expect(back.className).not.toMatch(/(^|\s)border(\s|$)/);
    expect(container.querySelector('[data-slot="badge"]')).toBeNull();
    await userEvent.click(back);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Given the md+ chrome, Then one stage plate per bar sits behind its own row, the two never fuse, and none nests', () => {
    const { container } = render(
      <ReaderChrome
        visible={true}
        seriesTitle="Kuro"
        chapterTitle="Ch. 1"
        currentPage={5}
        totalPages={10}
        mode="single"
        onModeChange={vi.fn<(mode: unknown) => void>()}
        onOpenChapterActions={vi.fn<() => void>()}
        onToggleFullscreen={vi.fn<() => void>()}
        onClose={vi.fn<() => void>()}
      />,
    );
    const top = container.querySelector('[data-testid="reader-chrome-plate-top"]')!;
    const bottom = container.querySelector('[data-testid="reader-chrome-plate-bottom"]')!;
    expect(container.querySelector('[data-testid="reader-chrome-stage"]')).toBeNull();
    // Two separate plates, neither inside the other, both inside the one toolbar.
    expect(top.contains(bottom)).toBe(false);
    expect(bottom.contains(top)).toBe(false);
    const toolbar = screen.getByRole('toolbar', { name: 'Reader controls', hidden: true });
    expect(toolbar.contains(top) && toolbar.contains(bottom)).toBe(true);
    for (const plate of [top, bottom]) {
      const glass = plate.querySelectorAll('[data-glass-tier]');
      expect(glass).toHaveLength(1);
      expect(glass[0]).toHaveAttribute('data-glass-tier', 'stage');
      expect(glass[0]).toHaveAttribute('aria-hidden', 'true');
      // The plate is a backdrop beside the controls, never their ancestor.
      for (const button of plate.querySelectorAll('button')) {
        expect(button.closest('[data-glass-tier]')).toBeNull();
      }
    }
    // The top plate stands 6px clear of its controls on all four sides (the row's own padding
    // above and below, the overhang at the sides); the bottom plate bleeds 4px around its row.
    const topGlass = top.querySelector('[data-glass-tier]');
    const bottomGlass = bottom.querySelector('[data-glass-tier]');
    expect(topGlass).toHaveClass('rounded-glass', 'absolute', 'inset-y-0', '-inset-x-1.5');
    expect(bottomGlass).toHaveClass('rounded-glass', 'absolute', '-inset-1');
    // The top row (title, view toggle, settings...) sits on the top plate, the rail row on the
    // bottom plate; no horizontal hairline joins them (only the vertical one inside the top row).
    const topRow = top.querySelector('[data-reader-chrome-row="top"]');
    expect(topRow).not.toBeNull();
    // The plate starts 12px below the stage top (`safe-area-top`) and the row keeps 6px vertical
    // padding inside it, so a control's hover fill and 4px focus ring stay clear of its top edge.
    expect(top.parentElement).toHaveClass('safe-area-x', 'safe-area-top');
    expect(topRow).toHaveClass('py-1.5');
    expect(top.querySelector('[data-reader-chrome-row="rail"]')).toBeNull();
    expect(bottom.querySelector('[data-reader-chrome-row="rail"]')).not.toBeNull();
    expect(bottom.querySelector('[data-reader-chrome-row="top"]')).toBeNull();
    const divider = container.querySelector('hr');
    expect(divider).not.toBeNull();
    expect(divider).toHaveClass('bg-stage-foreground/18');
    // The toolbar passes pointers through the stage; only the plates take them.
    expect(toolbar).toHaveClass('md:pointer-events-none');
    // No gradient band, no trough, no morphing highlight.
    expect(container.querySelector('[data-testid="reader-chrome-gradient"]')).toBeNull();
    expect(container.querySelector('[data-testid="reader-mode-highlight"]')).toBeNull();
    expect(container.innerHTML).not.toMatch(/bg-gradient|from-black|via-black/);
  });

  it('displays chapter title when provided', () => {
    render(
      <ReaderChrome
        visible={true}
        chapterTitle="Chapter 1: The Beginning"
        currentPage={1}
        totalPages={10}
      />,
    );

    expect(screen.getByText('Chapter 1: The Beginning')).toBeInTheDocument();
  });

  it('Given a source name, When the chrome is visible, Then attribution is quiet but present', () => {
    render(
      <ReaderChrome
        visible={true}
        chapterTitle="Chapter 1"
        sourceName="MangaDex"
        currentPage={1}
        totalPages={10}
      />,
    );

    expect(screen.getByTestId('reader-source')).toHaveTextContent('MangaDex');
    expect(screen.getByTestId('reader-source')).toHaveAttribute('title', 'MangaDex');
  });

  it('Given a fully downloaded chapter offline, When the chrome is visible, Then the metadata says Downloaded · Offline', () => {
    render(
      <ReaderChrome
        visible={true}
        chapterTitle="Chapter 1"
        sourceName="MangaDex"
        offline
        currentPage={1}
        totalPages={10}
      />,
    );

    expect(screen.getByTestId('reader-offline-metadata')).toHaveTextContent('Downloaded · Offline');
  });

  it('Given a partial or online chapter, Then no offline metadata renders', () => {
    render(
      <ReaderChrome visible={true} chapterTitle="Chapter 1" currentPage={1} totalPages={10} />,
    );
    expect(screen.queryByTestId('reader-offline-metadata')).toBeNull();
  });

  it('Given chapter actions, When the menu button is clicked, Then the handler runs', async () => {
    const user = userEvent.setup();
    const onOpenChapterActions = vi.fn<() => void>();
    render(
      <ReaderChrome
        visible={true}
        currentPage={1}
        totalPages={10}
        onOpenChapterActions={onOpenChapterActions}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'More reader controls' }));
    expect(onOpenChapterActions).toHaveBeenCalledTimes(1);
  });

  it('displays the page counter in the title metadata', () => {
    render(<ReaderChrome visible={true} currentPage={3} totalPages={20} />);

    // Exactly one counter exists per layout: the title metadata here (jsdom is not a
    // phone viewport), the rail counter on phones.
    expect(screen.getByTestId('reader-page-number')).toHaveTextContent('3 / 20');
    expect(screen.queryByTestId('reader-phone-page-count')).not.toBeInTheDocument();
  });

  it('Given phone layout, When the chrome renders, Then the counter sits by the rail and the badge is gone', () => {
    render(<ReaderChrome visible={true} currentPage={5} totalPages={10} phoneLayout />);

    expect(screen.getByTestId('reader-phone-page-count')).toHaveTextContent('5 / 10');
    expect(screen.queryByTestId('reader-page-number')).not.toBeInTheDocument();
  });

  it('Given the page number turned off, When the chrome renders, Then the badge is gone and the rail stays', () => {
    render(<ReaderChrome visible={true} currentPage={3} totalPages={20} showPageNumber={false} />);

    expect(screen.queryByText('3 / 20')).not.toBeInTheDocument();
    expect(screen.queryByTestId('reader-page-number')).not.toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Page slider' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeInTheDocument();
  });

  it('calls onPageChange when previous button is clicked', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn<(page: number) => void>();

    render(
      <ReaderChrome visible={true} currentPage={5} totalPages={10} onPageChange={onPageChange} />,
    );

    await user.click(screen.getByLabelText('Previous page'));
    expect(onPageChange).toHaveBeenCalledWith(4);
  });

  it('calls onPageChange when next button is clicked', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn<(page: number) => void>();

    render(
      <ReaderChrome visible={true} currentPage={5} totalPages={10} onPageChange={onPageChange} />,
    );

    await user.click(screen.getByLabelText('Next page'));
    expect(onPageChange).toHaveBeenCalledWith(6);
  });

  it('does not call onPageChange when at first page and previous is clicked', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn<(page: number) => void>();

    render(
      <ReaderChrome visible={true} currentPage={1} totalPages={10} onPageChange={onPageChange} />,
    );

    const prevButton = screen.getByLabelText('Previous page');
    await user.click(prevButton);
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it('does not call onPageChange when at last page and next is clicked', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn<(page: number) => void>();

    render(
      <ReaderChrome visible={true} currentPage={10} totalPages={10} onPageChange={onPageChange} />,
    );

    const nextButton = screen.getByLabelText('Next page');
    await user.click(nextButton);
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it('renders page slider with correct min/max values', () => {
    render(<ReaderChrome visible={true} currentPage={5} totalPages={20} />);

    const slider = screen.getByRole('slider', { name: 'Page slider' });
    expect(slider).toHaveAttribute('aria-valuemin', '1');
    expect(slider).toHaveAttribute('aria-valuemax', '20');
    expect(slider).toHaveAttribute('aria-valuenow', '5');
  });

  it('renders all reader mode buttons', () => {
    render(
      <ReaderChrome
        visible={true}
        currentPage={1}
        totalPages={10}
        mode="single"
        onModeChange={vi.fn<(mode: unknown) => void>()}
      />,
    );

    for (const name of ['Single', 'Double', 'Strip']) {
      const item = screen.getByRole('button', { name });
      // Icon on tablets, icon and label from `desktop` (1100px).
      expect(item.querySelector('svg')).not.toBeNull();
      expect(screen.getByText(name, { selector: 'span' })).toHaveClass('hidden', 'desktop:inline');
    }
  });

  it('Given a mode, When the switch renders, Then exactly one option is pressed for assistive tech', () => {
    render(
      <ReaderChrome
        visible={true}
        currentPage={1}
        totalPages={10}
        mode="double"
        onModeChange={vi.fn<(mode: unknown) => void>()}
      />,
    );

    expect(screen.getByRole('group', { name: 'View' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Single' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Double' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Strip' })).toHaveAttribute('aria-pressed', 'false');
    // The pressed item is a brighter plate fill on the same flat button: no trough, no pill.
    expect(screen.getByRole('button', { name: 'Double' }).className).toContain(
      'data-[pressed]:bg-stage-foreground/20',
    );
    expect(screen.getByRole('group', { name: 'View' }).closest('[data-glass-tier]')).toBeNull();
  });

  it('calls onModeChange when mode button is clicked', async () => {
    const user = userEvent.setup();
    const onModeChange = vi.fn<(mode: unknown) => void>();

    render(
      <ReaderChrome
        visible={true}
        currentPage={1}
        totalPages={10}
        mode="single"
        onModeChange={onModeChange}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Double' }));
    expect(onModeChange).toHaveBeenCalledWith('double');
    await user.click(screen.getByRole('button', { name: 'Strip' }));
    expect(onModeChange).toHaveBeenLastCalledWith('scroll');
  });

  it('fills the rail proportionally to the current page', () => {
    render(<ReaderChrome visible={true} currentPage={5} totalPages={10} />);

    expect(screen.getByTestId('reader-rail-fill')).toHaveClass('reader-progress-fill');
    expect(
      screen.getByTestId('reader-rail-fill').style.getPropertyValue('--reader-progress-scale'),
    ).toBe('0.4444444444444444');
  });

  it('Given a phone, Then one deck holds the title, the filmstrip and the chapter steps, each action once', () => {
    const { container } = render(
      <ReaderChrome
        visible={true}
        seriesTitle="Kuro"
        chapterTitle="Chapter 63"
        chapterLanguage="es"
        currentPage={5}
        totalPages={10}
        phoneLayout
        mode="single"
        onModeChange={vi.fn<(mode: unknown) => void>()}
        onOpenChapterActions={vi.fn<() => void>()}
        onOpenChapters={vi.fn<() => void>()}
        onClose={vi.fn<() => void>()}
      />,
    );

    const deck = screen.getByTestId('reader-chrome-plate-phone-deck');
    const glass = deck.querySelectorAll('[data-glass-tier]');
    expect(glass).toHaveLength(1);
    expect(glass[0]).toHaveAttribute('data-glass-tier', 'stage');
    expect(screen.getByTestId('reader-deck-title')).toHaveTextContent('KuroCh. 63 · ES');
    const controls = [...container.querySelectorAll('[data-reader-chrome-row] button')];
    expect(controls.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Chapters and language',
      'Settings',
      'Close reader',
      'Previous chapter',
      'Next chapter',
    ]);
    for (const button of controls) expect(button).toHaveClass('size-11');
    // The view toggle, More and the mouse page-turn buttons are not repeated here.
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More reader controls' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next page' })).toBeNull();
  });

  it('Given a phone with hideTitleControl, Then the deck omits duplicate title and close controls while keeping language, chapters, settings, filmstrip, and chapter steps', () => {
    const { container } = render(
      <ReaderChrome
        visible={true}
        seriesTitle="Kuro"
        chapterTitle="Chapter 63"
        chapterLanguage="es"
        currentPage={5}
        totalPages={10}
        phoneLayout
        hideTitleControl
        onOpenChapters={vi.fn<() => void>()}
        onClose={vi.fn<() => void>()}
      />,
    );

    expect(screen.queryByTestId('reader-deck-title')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close reader' })).toBeNull();
    expect(screen.getByTestId('reader-deck-language')).toHaveTextContent('es');
    const controls = [...container.querySelectorAll('[data-reader-chrome-row] button')];
    expect(controls.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Chapters and language',
      'Settings',
      'Previous chapter',
      'Next chapter',
    ]);
  });

  it('Given the phone filmstrip, When a page is tapped, Then the reader goes there and only near pages are drawn', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn<(page: number) => void>();
    const drawn = new Set<number>();
    render(
      <ReaderChrome
        visible={true}
        currentPage={100}
        totalPages={300}
        phoneLayout
        onPageChange={onPageChange}
        renderPageThumbnail={(page) => {
          drawn.add(page);
          return null;
        }}
      />,
    );

    const film = within(screen.getByRole('group', { name: 'Pages' }));
    expect(film.getAllByRole('button').length).toBeLessThan(30);
    const current = film.getByRole('button', { name: 'Page 100' });
    expect(current).toHaveAttribute('aria-current', 'page');
    // The active theme's primary, not the stage scope's own.
    expect(current).toHaveClass('outline-app-primary');
    expect(drawn.has(100)).toBe(true);
    expect(drawn.size).toBeLessThan(30);
    await user.click(film.getByRole('button', { name: 'Page 102' }));
    expect(onPageChange).toHaveBeenCalledWith(102);
  });

  it('Given the phone filmstrip, When tabbed into, Then it is one stop and the arrows, Home and End move along it', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn<(page: number) => void>();
    const readerKeys = vi.fn<(event: Event) => void>();
    document.addEventListener('keydown', readerKeys);
    render(
      <ReaderChrome
        visible={true}
        currentPage={100}
        totalPages={300}
        phoneLayout
        onPageChange={onPageChange}
        onOpenSettings={() => {}}
        onNextChapter={() => {}}
      />,
    );
    const frame = (page: number) => screen.getByRole('button', { name: `Page ${page}` });

    await user.tab();
    expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus();
    await user.tab();
    expect(frame(100)).toHaveFocus();
    readerKeys.mockClear();
    await user.keyboard('{ArrowRight}');
    expect(frame(101)).toHaveFocus();
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(frame(99)).toHaveFocus();
    // Far frames are not mounted until focus goes there.
    expect(screen.queryByRole('button', { name: 'Page 300' })).toBeNull();
    await user.keyboard('{End}');
    expect(frame(300)).toHaveFocus();
    await user.keyboard('{ArrowRight}{Home}');
    expect(frame(1)).toHaveFocus();
    // None of these keys reached the reader, which would have turned the page.
    expect(readerKeys).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(onPageChange).toHaveBeenCalledExactlyOnceWith(1);

    await user.tab();
    expect(screen.getByRole('button', { name: 'Next chapter' })).toHaveFocus();
    // Leaving puts the stop back on the page being read.
    await user.tab({ shift: true });
    expect(frame(100)).toHaveFocus();
    document.removeEventListener('keydown', readerKeys);
  });

  it('Given the chrome layouts, Then the reading insets stay the fixed 390 and 1280 geometry', () => {
    // The redesign repaints the chrome only: the fit and tap-zone insets are unchanged.
    expect(resolveReaderChromeInsets(390)).toEqual({ top: 64, right: 0, bottom: 112, left: 0 });
    expect(resolveReaderChromeInsets(1280)).toEqual({ top: 96, right: 0, bottom: 48, left: 0 });
    expect(resolveReaderChromeInsets(390)).toBe(READER_PHONE_CHROME_INSETS);
    expect(resolveReaderChromeInsets(1280)).toBe(READER_CHROME_INSETS);
  });

  it('Given the stage chrome, Then it paints from stage tokens only, with a .96 press', () => {
    for (const phoneLayout of [false, true]) {
      const { container, unmount } = render(
        <ReaderChrome
          visible={true}
          currentPage={5}
          totalPages={10}
          phoneLayout={phoneLayout}
          mode="single"
          onModeChange={vi.fn<(mode: unknown) => void>()}
          onClose={vi.fn<() => void>()}
          seriesTitle="Kuro"
        />,
      );
      const html = container.innerHTML;
      expect(html).not.toMatch(/(bg|text|border|ring|from|via|to)-(black|white)\b/);
      expect(html).not.toMatch(/(bg|text|border)-\[#/);
      expect(html).not.toMatch(/(bg|text)-(primary|foreground|muted-foreground)\b/);
      expect(html).not.toContain('active:scale-95');
      for (const button of container.querySelectorAll('button')) {
        expect(button.className).toContain('active:scale-96');
        expect(button.className).not.toMatch(/translate/);
      }
      unmount();
    }
  });

  it('Given reduced motion, When the chrome shows, Then it lands at once (zero duration)', () => {
    motion.reduced = true;
    try {
      const { rerender } = render(<ReaderChrome visible={false} currentPage={1} totalPages={3} />);
      rerender(<ReaderChrome visible={true} currentPage={1} totalPages={3} />);
      expect(chromeShow).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ duration: 0 }),
      );
    } finally {
      motion.reduced = false;
    }
  });

  it('Given phone chapter controls, When clicked, Then chapter steps, the picker and the exit each run their own action', async () => {
    const user = userEvent.setup();
    const onPreviousChapter = vi.fn<() => void>();
    const onNextChapter = vi.fn<() => void>();
    const onClose = vi.fn<() => void>();
    const onOpenChapters = vi.fn<() => void>();
    render(
      <ReaderChrome
        visible={true}
        currentPage={5}
        totalPages={10}
        phoneLayout
        onPreviousChapter={onPreviousChapter}
        onNextChapter={onNextChapter}
        onOpenChapters={onOpenChapters}
        onClose={onClose}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Previous chapter' }));
    await user.click(screen.getByRole('button', { name: 'Next chapter' }));
    await user.click(screen.getByRole('button', { name: 'Chapters and language' }));
    expect(onOpenChapters).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Close reader' }));
    expect(onPreviousChapter).toHaveBeenCalledTimes(1);
    expect(onNextChapter).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Given no chapter handlers, When the phone row renders, Then its chapter steps are disabled and no picker is offered', () => {
    render(<ReaderChrome visible={true} currentPage={1} totalPages={3} phoneLayout />);

    expect(screen.getByRole('button', { name: 'Previous chapter' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next chapter' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Chapters and language' })).toBeNull();
  });

  it('Given configured shortcuts, When the chrome renders, Then page and chapter buttons carry aria-keyshortcuts', () => {
    render(
      <ReaderChrome
        visible={true}
        currentPage={5}
        totalPages={10}
        shortcuts={[
          { action: 'nextPage', key: 'ArrowRight' },
          { action: 'prevChapter', key: 'ArrowLeft', modifiers: ['Shift'] },
        ]}
        onPreviousChapter={vi.fn<() => void>()}
        onNextChapter={vi.fn<() => void>()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Next page' })).toHaveAttribute(
      'aria-keyshortcuts',
      'ArrowRight',
    );
    expect(screen.getByRole('button', { name: 'Previous chapter' })).toHaveAttribute(
      'aria-keyshortcuts',
      'Shift+ArrowLeft',
    );
    expect(screen.getByRole('button', { name: 'Settings' })).not.toHaveAttribute(
      'aria-keyshortcuts',
    );
  });

  it('keeps the stage chrome neutral: no coral hover on the controls', () => {
    const { container } = render(
      <ReaderChrome
        visible={true}
        currentPage={5}
        totalPages={10}
        mode="single"
        onModeChange={vi.fn<(mode: unknown) => void>()}
      />,
    );

    expect(container.innerHTML).not.toContain('hover:bg-primary');
    for (const button of container.querySelectorAll('[role="toolbar"] button')) {
      expect(button.className).not.toContain('hover:bg-primary');
    }
  });
});
