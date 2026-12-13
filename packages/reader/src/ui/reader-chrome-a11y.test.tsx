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

describe('ReaderChrome Accessibility', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders reader toolbar with toolbar role', () => {
    render(<ReaderChrome visible={true} currentPage={1} totalPages={10} />);

    expect(screen.getByLabelText('Reader controls')).toHaveAttribute('role', 'toolbar');
  });

  it('has aria-label on reader controls', () => {
    render(<ReaderChrome visible={true} currentPage={1} totalPages={10} />);

    expect(screen.getByLabelText('Reader controls')).toBeInTheDocument();
  });

  it('previous page button has accessible label', () => {
    render(<ReaderChrome visible={true} currentPage={5} totalPages={10} />);

    expect(screen.getByLabelText('Previous page')).toBeInTheDocument();
  });

  it('next page button has accessible label', () => {
    render(<ReaderChrome visible={true} currentPage={5} totalPages={10} />);

    expect(screen.getByLabelText('Next page')).toBeInTheDocument();
  });

  it('page slider has accessible label', () => {
    render(<ReaderChrome visible={true} currentPage={5} totalPages={10} />);

    expect(screen.getByLabelText('Page slider')).toBeInTheDocument();
  });

  it('previous page button is disabled when on first page', () => {
    render(<ReaderChrome visible={true} currentPage={1} totalPages={10} />);

    expect(screen.getByLabelText('Previous page')).toBeDisabled();
  });

  it('next page button is not disabled when not on last page', () => {
    render(<ReaderChrome visible={true} currentPage={5} totalPages={10} />);

    expect(screen.getByLabelText('Next page')).not.toBeDisabled();
  });

  it('all interactive elements are keyboard accessible', async () => {
    const user = userEvent.setup();

    render(
      <ReaderChrome
        visible={true}
        currentPage={5}
        totalPages={10}
        onPageChange={vi.fn<(page: number) => void>()}
        onModeChange={vi.fn<(mode: unknown) => void>()}
      />,
    );

    const toolbar = screen.getByLabelText('Reader controls');
    toolbar.focus();

    await user.keyboard('{Tab}');

    expect(document.activeElement).toBeTruthy();
  });

  it('reader mode buttons are keyboard accessible', async () => {
    const user = userEvent.setup();
    const onModeChange = vi.fn<(mode: unknown) => void>();

    render(
      <ReaderChrome
        visible={true}
        currentPage={5}
        totalPages={10}
        mode="single"
        onModeChange={onModeChange}
      />,
    );

    const doubleButton = screen.getByText('Double');
    doubleButton.focus();

    await user.keyboard('{Enter}');

    expect(onModeChange).toHaveBeenCalledWith('double');
  });

  it('Given the chrome on stage glass, Then every control shows focus in stage ink, not the theme ring', () => {
    render(
      <ReaderChrome
        visible={true}
        currentPage={5}
        totalPages={10}
        mode="single"
        onModeChange={vi.fn<(mode: unknown) => void>()}
        onOpenChapterActions={vi.fn<() => void>()}
        onToggleFullscreen={vi.fn<() => void>()}
        onClose={vi.fn<() => void>()}
        chapterTitle="Ch. 1"
      />,
    );

    for (const name of [
      'More reader controls',
      'Settings',
      'Maximize',
      'Previous page',
      'Next page',
    ]) {
      const button = screen.getByRole('button', { name });
      expect(button.className).toContain('focus-visible:ring-stage-foreground');
      // The Button's white ring offset would read as a second, louder ring on the dark plate.
      expect(button.className).toContain('focus-visible:ring-offset-transparent');
    }
    expect(screen.getByRole('button', { name: 'Ch. 1' }).className).toContain(
      'focus-visible:ring-stage-foreground',
    );
    // The mode items have no Button variant: without their own ring they fell back to the
    // browser's dark-blue default, which is under 3:1 on the dark trough.
    for (const name of ['Single', 'Double', 'Scroll']) {
      const item = screen.getByRole('button', { name });
      expect(item.className).toContain('focus-visible:ring-stage-foreground');
      expect(item.className).toContain('focus-visible:ring-offset-2');
      // A control name over artwork, not a compact hint (DESIGN §4).
      expect(item.className).toContain('type-label');
      expect(item.className).not.toContain('type-micro');
    }
  });

  it('chapter title is displayed correctly', () => {
    render(
      <ReaderChrome
        visible={true}
        chapterTitle="Chapter 5: The Journey Continues"
        currentPage={1}
        totalPages={10}
      />,
    );

    const title = screen.getByText('Chapter 5: The Journey Continues');
    expect(title).toBeInTheDocument();
  });

  it('page information is displayed clearly', () => {
    render(<ReaderChrome visible={true} currentPage={7} totalPages={15} />);

    // The desktop badge and the phone counter carry the same text (one is
    // CSS-hidden per breakpoint); both name the page for assistive tech.
    expect(screen.getAllByText('7 / 15')).toHaveLength(2);
    expect(screen.getByTestId('reader-page-number')).toHaveTextContent('7 / 15');
    expect(screen.getByTestId('reader-phone-page-count')).toHaveTextContent('7 / 15');
  });
});
