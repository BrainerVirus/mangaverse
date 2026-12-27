import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BrandMark, THEME_PET_IDS } from '../index.js';

/** Everything after the head: the eyes and the book. */
const body = (svg: Element | null) =>
  svg?.innerHTML.slice(svg.innerHTML.indexOf('<g class="brand-eye"'));

describe('BrandMark', () => {
  it('swaps only the head between pets', () => {
    const marks = THEME_PET_IDS.map(
      (pet) => render(<BrandMark pet={pet} />).container.firstElementChild,
    );
    expect(new Set(marks.map((mark) => mark?.innerHTML)).size).toBe(THEME_PET_IDS.length);
    expect(new Set(marks.map(body)).size).toBe(1);
  });

  it('is decorative and paints theme tokens only', () => {
    const { container } = render(<BrandMark size="lg" />);
    const mark = container.querySelector('svg');
    expect(mark).toHaveAttribute('aria-hidden', 'true');
    expect(mark).toHaveAttribute('data-pet', 'sumi');
    expect(mark?.innerHTML).toContain('var(--brand-tile)');
    expect(mark?.innerHTML).not.toMatch(/#[\da-f]{3,6}/i);
  });

  it('renders all pet heads keyed for CSS switching when pet is auto (#800)', () => {
    const { container } = render(<BrandMark pet="auto" size="md" />);
    const mark = container.querySelector('svg');
    expect(mark).toHaveAttribute('data-pet', 'auto');
    const heads = [...container.querySelectorAll('[data-brand-head]')].map((el) =>
      el.getAttribute('data-brand-head'),
    );
    expect(heads).toEqual([...THEME_PET_IDS]);
    expect(mark?.innerHTML).not.toMatch(/#[\da-f]{3,6}/i);
  });
});
