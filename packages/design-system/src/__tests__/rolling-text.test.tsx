import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RollingText } from '../components/rolling-text.js';

const digits = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-digit]')];

describe('RollingText', () => {
  it('Given a line with a number, Then assistive tech gets the line whole and once', () => {
    const { container } = render(<RollingText text="1,204 chapters read" />);
    expect(screen.getByText('1,204 chapters read')).toBeInTheDocument();
    expect(container.querySelector('[aria-hidden]')).toHaveTextContent('1,204 chapters read');
    expect(digits(container).map((digit) => digit.dataset['digit'])).toEqual(['1', '2', '0', '4']);
  });

  it('When the number changes, Then each digit keeps its reel by its place from the end', () => {
    const { container, rerender } = render(<RollingText text="19 chapters" />);
    const [tens, ones] = digits(container);
    rerender(<RollingText text="20 chapters" />);
    expect(digits(container)).toEqual([tens, ones]);
    rerender(<RollingText text="120 chapters" />);
    expect(digits(container).slice(1)).toEqual([tens, ones]);
    expect(digits(container).map((digit) => digit.dataset['digit'])).toEqual(['1', '2', '0']);
  });

  it('Given no number, Then it is the plain line', () => {
    const { container } = render(<RollingText text="Not started" />);
    expect(digits(container)).toEqual([]);
    expect(screen.getAllByText('Not started')).toHaveLength(2);
  });
});
