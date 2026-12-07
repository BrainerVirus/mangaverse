// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReaderChrome } from './index.js';

vi.mock('@app/design-system/motion', async () => {
  const actual = await vi.importActual('@app/design-system/motion');
  return {
    ...actual,
    useReducedMotion: () => false,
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

  it('Given a way out, When the chrome renders, Then the back pill carries series and chapter in place of the separate title', async () => {
    const onClose = vi.fn<() => void>();
    render(
      <ReaderChrome
        visible={true}
        seriesTitle="Kuro no Shoukanshi"
        chapterTitle="Ch. 1 - The Summoner"
        currentPage={1}
        totalPages={3}
        onClose={onClose}
      />,
    );
    const back = screen.getByRole('button', { description: 'Closes the reader' });
    expect(back).toHaveAttribute('data-variant', 'pill');
    // Phones show the chapter first; the full label from `sm` up (only one is displayed).
    expect(back).toContainElement(screen.getByText('Ch. 1 · Kuro no Shoukanshi'));
    // Top of the row, where the pending header and the hidden-chrome exit put the pill too.
    const group = back.closest('[data-glass-tier]')?.parentElement;
    expect(group?.className).toContain('self-start');
    expect(screen.getAllByText('Kuro no Shoukanshi · Ch. 1 - The Summoner')).toHaveLength(1);
    await userEvent.click(back);
    expect(onClose).toHaveBeenCalledTimes(1);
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

  it('displays page badge with correct format', () => {
    render(<ReaderChrome visible={true} currentPage={3} totalPages={20} />);

    expect(screen.getByText('3 / 20')).toBeInTheDocument();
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

    expect(screen.getByText('Single')).toBeInTheDocument();
    expect(screen.getByText('Double')).toBeInTheDocument();
    expect(screen.getByText('Scroll')).toBeInTheDocument();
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

    expect(screen.getByRole('group', { name: 'Page layout' })).toBeInTheDocument();
    expect(screen.getByText('Single')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Double')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Scroll')).toHaveAttribute('aria-pressed', 'false');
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

    await user.click(screen.getByText('Double'));
    expect(onModeChange).toHaveBeenCalledWith('double');
  });

  it('fills the rail proportionally to the current page', () => {
    render(<ReaderChrome visible={true} currentPage={5} totalPages={10} />);

    expect(screen.getByTestId('reader-rail-fill')).toHaveClass('reader-progress-fill');
    expect(
      screen.getByTestId('reader-rail-fill').style.getPropertyValue('--reader-progress-scale'),
    ).toBe('0.4444444444444444');
  });

  it('floats a stage plate under each control row and keeps the thin mode pill', () => {
    const { container } = render(
      <ReaderChrome
        visible={true}
        currentPage={5}
        totalPages={10}
        mode="single"
        onModeChange={vi.fn<(mode: unknown) => void>()}
      />,
    );

    expect(container.querySelector('[data-testid="reader-chrome-gradient"]')).toHaveClass(
      'bg-gradient-to-b',
      'from-black/85',
      'to-transparent',
    );

    // Phones keep one merged row behind one inset plate; `md` up splits it into two plates.
    for (const testId of ['reader-chrome-plate-phone', 'reader-chrome-stage']) {
      const plate = container.querySelector(`[data-testid="${testId}"]`);
      expect(plate).toHaveAttribute('aria-hidden', 'true');
      const surface = plate?.querySelector('[data-glass-tier]');
      expect(surface).toHaveAttribute('data-glass-tier', 'stage');
      expect(surface).toHaveClass('rounded-glass');
    }
    const rail = container.querySelector('[data-testid="reader-chrome-plate-rail"]');
    const railSurface = rail?.querySelector('[data-glass-tier]');
    expect(railSurface).toHaveAttribute('data-glass-tier', 'stage');
    expect(railSurface).toHaveClass('rounded-glass');

    // The plates are section plates, not the old full-bleed band. The desktop top plate pads
    // upward and to the right so its content keeps the pending-header anchor while the plate
    // still reads as a floating surface.
    expect(container.querySelector('[data-testid="reader-chrome-stage"]')).toHaveClass(
      'absolute',
      '-top-1.5',
      'inset-x-0',
      'bottom-0',
      'hidden',
      'md:block',
    );
    expect(container.querySelector('[data-testid="reader-chrome-plate-phone"]')).toHaveClass(
      'md:hidden',
    );
    expect(container.querySelector('[data-testid="reader-mode-switcher"]')).toHaveAttribute(
      'data-glass-tier',
      'thin',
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
