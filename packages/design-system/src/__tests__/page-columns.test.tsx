import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PageColumn, PageColumns } from '../components/page-columns.js';

describe('PageColumns', () => {
  it('keeps the groups in reading order and measures its own room', () => {
    const { container } = render(
      <PageColumns>
        <PageColumn>
          <button type="button">First</button>
          <button type="button">Second</button>
        </PageColumn>
        <PageColumn>
          <button type="button">Third</button>
        </PageColumn>
      </PageColumns>,
    );
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'First',
      'Second',
      'Third',
    ]);
    expect(container.firstElementChild).toHaveClass('@container');
    expect(container.firstElementChild?.firstElementChild).toHaveClass('page-columns');
  });

  it('steps its columns and the cards in them by the same gap', () => {
    const { container } = render(
      <PageColumns gap="loose">
        <PageColumn>content</PageColumn>
      </PageColumns>,
    );
    expect(container.querySelector('.page-columns')).toHaveClass('gap-6');
    expect(container.querySelector('[data-slot="page-column"]')).toHaveClass('gap-6');
  });
});
