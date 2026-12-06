// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chapterNumberLabel, compactReadingLabel, ReaderBackPill, readingLabel } from './index.js';

describe('ReaderBackPill', () => {
  afterEach(cleanup);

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
    const anchor = screen.getByRole('button').closest('[data-glass-tier]');
    expect(anchor?.className).toContain('max-w-md');
    expect(anchor?.className).toContain('min-w-0');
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

  it('Given a compact label, Then phones show it chapter first and sm up shows the full label, one at a time', () => {
    render(
      <ReaderBackPill
        label="Kuro no Shoukanshi · Ch. 1 - The Summoner"
        compactLabel="Ch. 1 · Kuro no Shoukanshi"
      />,
    );
    const button = screen.getByRole('button', { description: 'Closes the reader' });
    const compact = screen.getByText('Ch. 1 · Kuro no Shoukanshi');
    const full = screen.getByText('Kuro no Shoukanshi · Ch. 1 - The Summoner');
    // jsdom has no stylesheet, so the breakpoint shows in the classes: exactly one is displayed.
    expect(compact.className.split(' ')).toEqual(expect.arrayContaining(['sm:hidden', 'truncate']));
    expect(compact.className.split(' ')).not.toContain('hidden');
    expect(full.className.split(' ')).toEqual(
      expect.arrayContaining(['hidden', 'sm:inline', 'truncate']),
    );
    expect(button).toContainElement(compact);
    expect(button).toContainElement(full);
    expect(button).not.toHaveAttribute('aria-label');
    expect(button.className).toContain('h-11');
  });

  it('Given a compact label equal to the label, Then one label is rendered', () => {
    render(<ReaderBackPill label="Ch. 1" compactLabel="Ch. 1" />);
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
});
