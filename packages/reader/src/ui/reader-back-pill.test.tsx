// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setInAppReducedMotionPreference } from '@app/design-system/motion';
import { chapterNumberLabel, compactReadingLabel, ReaderBackPill, readingLabel } from './index.js';

describe('ReaderBackPill', () => {
  afterEach(() => {
    setInAppReducedMotionPreference(false);
    cleanup();
  });

  it('Given what is being read, Then the pill shows it after a chevron and its name is that visible text alone', () => {
    render(<ReaderBackPill label="Kuro no Shoukanshi · Ch. 1" onClick={() => {}} />);
    const button = screen.getByRole('button', { name: 'Kuro no Shoukanshi · Ch. 1' });
    expect(button).toHaveTextContent('Kuro no Shoukanshi · Ch. 1');
    expect(button).not.toHaveAttribute('aria-label');
    expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(button).toHaveAttribute('data-variant', 'pill');
  });

  it('Given the pill, Then its accessible name equals its visible text and its description says what it does', () => {
    render(<ReaderBackPill label="Kuro no Shoukanshi · Ch. 1 - The Summoner" />);
    const button = screen.getByRole('button');
    expect(button).toHaveAccessibleName(button.textContent ?? '');
    expect(button).toHaveAccessibleDescription('Closes the reader');
  });

  it('Given a long title, Then the label truncates inside a bounded pill instead of pushing the controls', () => {
    render(<ReaderBackPill label={`${'A very long series title '.repeat(8)}· Ch. 12`} />);
    const label = screen.getByText(/A very long series title/);
    expect(label.className).toContain('truncate');
    expect(label.className).toContain('min-w-0');
    const button = screen.getByRole('button');
    const anchor = button.closest('[data-glass-tier]');
    expect(anchor?.className).toContain('max-w-md');
    expect(anchor?.className).toContain('min-w-0');
    // Outer GlassSurface must not clip the button's focus-visible ring; clipping stays on the button.
    expect(anchor?.className).not.toContain('overflow-hidden');
    expect(button.className).toContain('overflow-hidden');
    expect(button.className).toContain('focus-visible:ring-2');
  });

  it('Given either variant, Then there is no hover tooltip: the pill says what it is, and Esc needs no hint on touch', () => {
    render(
      <>
        <ReaderBackPill label="Ch. 1" />
        <ReaderBackPill variant="round" />
      </>,
    );
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(screen.queryByText(/Esc/)).toBeNull();
  });

  it('Given the round variant, Then it is the chevron alone with the same name and size', () => {
    render(<ReaderBackPill variant="round" label="Ch. 1" />);
    const button = screen.getByRole('button', { name: 'Close reader' });
    expect(button).toHaveAttribute('data-variant', 'round');
    expect(button).toHaveTextContent('');
    // A 44px target, the reader chrome's minimum.
    expect(button.className).toContain('w-11');
    expect(button.className).toContain('h-11');
  });

  it('Given no label, Then the pill falls back to the round button', () => {
    render(<ReaderBackPill />);
    expect(screen.getByRole('button', { name: 'Close reader' })).toHaveAttribute(
      'data-variant',
      'round',
    );
  });

  it('Given the keyboard, When the pill takes focus and Enter or Space is pressed, Then it closes, with a visible focus ring', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn<() => void>();
    render(<ReaderBackPill label="Ch. 1" onClick={onClick} />);
    await user.tab();
    const button = screen.getByRole('button', { description: 'Closes the reader' });
    expect(button).toHaveFocus();
    expect(button.className).toContain('focus-visible:ring-2');
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('Given a series and chapter meta, Then the pill is the two-line series-over-chapter control at every width', () => {
    render(<ReaderBackPill label="Kuro no Shoukanshi" meta="Ch. 1" />);
    const button = screen.getByRole('button', { description: 'Closes the reader' });
    const series = screen.getByText('Kuro no Shoukanshi');
    const meta = screen.getByText('Ch. 1');
    expect(series.className).toContain('truncate');
    expect(series.className).toContain('min-w-0');
    expect(meta.className).toContain('truncate');
    expect(meta.className).toContain('min-w-0');
    expect(button).toContainElement(series);
    expect(button).toContainElement(meta);
    expect(button).not.toHaveAttribute('aria-label');
    expect(button.className).toContain('h-11');
    expect(button.querySelector('.sm\\:hidden')).toBeNull();
  });

  it('Given a title with no separate meta, Then one line is rendered', () => {
    render(<ReaderBackPill label="Ch. 1" />);
    expect(screen.getAllByText('Ch. 1')).toHaveLength(1);
  });

  it('Given chapter titles, Then the chapter number is read from the common spellings', () => {
    expect(chapterNumberLabel('Ch. 1 - The Summoner')).toBe('Ch. 1');
    expect(chapterNumberLabel('Chapter 12: The Door')).toBe('Ch. 12');
    expect(chapterNumberLabel('Vol. 2 Chap. 10.5')).toBe('Ch. 10.5');
    expect(chapterNumberLabel('ch.7')).toBe('Ch. 7');
    expect(chapterNumberLabel('The Door')).toBeUndefined();
    expect(chapterNumberLabel('Chaos 3')).toBeUndefined();
    expect(chapterNumberLabel(undefined)).toBeUndefined();
    expect(compactReadingLabel('Kuro no Shoukanshi', 'Ch. 1 - The Summoner')).toBe(
      'Ch. 1 · Kuro no Shoukanshi',
    );
    expect(compactReadingLabel(undefined, 'Chapter 12: The Door')).toBeUndefined();
    expect(compactReadingLabel('Kuro no Shoukanshi', 'The Door')).toBeUndefined();
  });

  it('Given series and chapter, Then the label joins what is known', () => {
    expect(readingLabel('Kuro no Shoukanshi', 'Ch. 1')).toBe('Kuro no Shoukanshi · Ch. 1');
    expect(readingLabel(undefined, 'Ch. 1')).toBe('Ch. 1');
    expect(readingLabel('', undefined)).toBeUndefined();
  });

  it('Given variant toggling between pill and round, Then the same button DOM node stays mounted and swaps accessible semantics cleanly', () => {
    const { rerender } = render(
      <ReaderBackPill variant="pill" label="Horimiya" meta="Ch. 126" onClick={() => {}} />,
    );
    const pillButton = screen.getByRole('button', { description: 'Closes the reader' });
    expect(pillButton).toHaveAttribute('data-variant', 'pill');
    expect(pillButton).toHaveTextContent('HorimiyaCh. 126');

    rerender(<ReaderBackPill variant="round" label="Horimiya" meta="Ch. 126" onClick={() => {}} />);
    const roundButton = screen.getByRole('button', { name: 'Close reader' });
    expect(roundButton).toBe(pillButton);
    expect(roundButton).toHaveAttribute('data-variant', 'round');
    expect(roundButton).not.toHaveAttribute('aria-describedby');

    rerender(
      <ReaderBackPill variant="pill" bare label="Horimiya" meta="Ch. 126" onClick={() => {}} />,
    );
    const expandedAgain = screen.getByRole('button', { description: 'Closes the reader' });
    expect(expandedAgain).toBe(pillButton);
    expect(expandedAgain).toHaveAttribute('data-variant', 'pill');
    expect(expandedAgain.closest('[data-glass-tier]')).toBeNull();
  });

  it('Given reduced motion, When toggling between pill and round, Then it snaps immediately with no ghost or inline width', () => {
    setInAppReducedMotionPreference(true);
    const { rerender } = render(
      <ReaderBackPill variant="pill" label="Horimiya" meta="Ch. 126" onClick={() => {}} />,
    );
    const button = screen.getByRole('button', { description: 'Closes the reader' });

    rerender(<ReaderBackPill variant="round" label="Horimiya" meta="Ch. 126" onClick={() => {}} />);
    expect(button).toHaveAttribute('data-variant', 'round');
    expect(button.querySelector('[data-back-pill-ghost]')).toBeNull();
    expect(button.style.width).toBe('');

    rerender(<ReaderBackPill variant="pill" label="Horimiya" meta="Ch. 126" onClick={() => {}} />);
    expect(button).toHaveAttribute('data-variant', 'pill');
    expect(button.style.width).toBe('');
  });

  it('Given animate={false}, When metadata hydrates or variant toggles, Then width snaps cleanly with no inline width tween or ghost', () => {
    const { rerender } = render(
      <ReaderBackPill label="Chapter 1" animate={false} onClick={() => {}} />,
    );
    const button = screen.getByRole('button', { description: 'Closes the reader' });
    let width = 114;
    vi.spyOn(button, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          width,
          height: 44,
          top: 0,
          left: 0,
          right: width,
          bottom: 44,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect,
    );

    width = 155;
    rerender(
      <ReaderBackPill label="Kuro no Shoukanshi" meta="Ch. 1" animate={false} onClick={() => {}} />,
    );
    expect(button).toHaveTextContent('Kuro no ShoukanshiCh. 1');
    expect(button.style.width).toBe('');
    expect(button.querySelector('[data-back-pill-ghost]')).toBeNull();

    rerender(
      <ReaderBackPill
        variant="round"
        label="Kuro no Shoukanshi"
        meta="Ch. 1"
        animate={false}
        onClick={() => {}}
      />,
    );
    expect(button).toHaveAttribute('data-variant', 'round');
    expect(button.style.width).toBe('');
    expect(button.querySelector('[data-back-pill-ghost]')).toBeNull();
  });
});
