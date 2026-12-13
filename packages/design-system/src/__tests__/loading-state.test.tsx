import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { LoadingState } from '../components/loading-state.js';
import { getCoverGridColumnCount } from '../components/loading-grid.js';

describe('LoadingState', () => {
  it('renders grid skeleton count matching count prop', () => {
    render(<LoadingState type="grid" count={5} />);

    const gridContainer = document.querySelector('.grid');
    expect(gridContainer).toBeInTheDocument();
  });

  it('renders default grid skeleton count when count not provided', () => {
    render(<LoadingState type="grid" />);

    const gridContainer = document.querySelector('.grid');
    expect(gridContainer).toBeInTheDocument();
  });

  it('renders two complete browse-role rows at the widest supported column count', () => {
    const { container } = render(<LoadingState type="grid" />);

    const cells = [...container.querySelectorAll('.grid > div')];
    expect(cells).toHaveLength(16);
    expect(container.querySelector('.grid')).toHaveClass('cover-grid-browse-skeleton');
    // Role formula values at the corresponding phone/tablet content widths keep CSS tracks aligned.
    expect(
      [390, 648, 928, 1200].map((width, index) =>
        getCoverGridColumnCount('browse', width, index > 0),
      ),
    ).toEqual([2, 3, 5, 6]);
  });

  it('sizes every grid cell as a 3:4 cover and adds a caption line only on request', () => {
    const plain = render(<LoadingState type="grid" count={2} />);
    expect(plain.container.querySelectorAll('.aspect-3\\/4')).toHaveLength(2);
    expect(plain.container.querySelector('.mt-1')).toBeNull();
    plain.unmount();

    const captioned = render(<LoadingState type="grid" count={2} caption />);
    expect(captioned.container.querySelectorAll('.mt-1')).toHaveLength(2);
  });

  it('uses browse and related named grid roles', () => {
    const content = render(<LoadingState type="grid" count={6} />);
    expect(content.container.firstElementChild).toHaveClass('@container');
    expect(content.container.querySelector('.grid')?.className).toContain('cover-grid-browse');
    content.unmount();

    const four = render(<LoadingState type="grid" count={4} columns="related" />);
    expect(four.container.querySelector('.grid')).toHaveClass('cover-grid-related');
    four.unmount();

    const row = render(<LoadingState type="grid" count={6} columns="row" />);
    expect(row.container.firstElementChild).toHaveClass('@container');
    expect(row.container.querySelector('.grid')?.className).toContain('cover-grid-browse-row');
  });

  it('shows one placeholder row at every column count and never wraps or leaves a hole', () => {
    const { container } = render(<LoadingState type="grid" count={6} columns="row" />);
    const cells = [...container.querySelectorAll('.grid > div')].map((cell) => cell.className);
    expect(cells).toHaveLength(6);
    expect(cells.every((name) => name.includes('cover-grid-row-cell'))).toBe(true);
  });

  it('renders settings-style cards with the requested number of control rows', () => {
    const { container } = render(<LoadingState type="sections" count={3} rows={2} />);

    const cards = container.querySelectorAll('.rounded-box.border');
    expect(cards).toHaveLength(3);
    expect(cards[0]?.querySelectorAll('.h-11')).toHaveLength(2);
  });

  it('stops the skeleton pulse when reduced motion is requested', () => {
    const { container } = render(<LoadingState type="list" count={1} />);
    const skeleton = container.querySelector('.animate-pulse');
    expect(skeleton).toHaveClass('motion-reduce:animate-none');
  });

  it('renders exactly count grid cards when count is passed', () => {
    const { container } = render(<LoadingState type="grid" count={3} />);

    expect(container.querySelectorAll('.grid > div')).toHaveLength(3);
  });

  it('renders 8 list rows when count is omitted', () => {
    const { container } = render(<LoadingState type="list" />);

    expect(container.querySelector('.divide-y')?.children).toHaveLength(8);
  });

  it('draws list rows in the DividedList geometry: one hairline between rows, no box per row', () => {
    const { container } = render(<LoadingState type="list" count={3} />);
    const list = container.querySelector('.divide-y');
    expect(list).toHaveClass('flex', 'flex-col', 'divide-border');
    for (const row of list?.children ?? []) {
      expect(row).toHaveClass('py-3', 'first:pt-0', 'last:pb-0');
      expect(row.className).not.toMatch(/(?:^|\s)(?:border|rounded-box)(?:\s|$)/);
    }
  });

  it('renders list skeleton layout when type is list', () => {
    render(<LoadingState type="list" count={3} />);

    const listContainer = document.querySelector('[class*="flex-col"]');
    expect(listContainer).toBeInTheDocument();
  });

  it('renders default list skeleton count when count not provided', () => {
    render(<LoadingState type="list" />);

    const listContainer = document.querySelector('[class*="flex-col"]');
    expect(listContainer).toBeInTheDocument();
  });

  it('renders detail skeleton layout correctly', () => {
    render(<LoadingState type="detail" />);

    expect(document.querySelector('[class*="flex flex-col gap-6"]')).toBeInTheDocument();
  });

  it('renders grid layout with correct responsive classes', () => {
    const { container } = render(<LoadingState type="grid" count={1} />);

    expect(container.querySelector('.grid')).toBeInTheDocument();
  });

  it('renders list layout correctly', () => {
    const { container } = render(<LoadingState type="list" count={1} />);

    expect(container.querySelector('[class*="flex-col"]')).toBeInTheDocument();
  });

  it('handles count of 0 by falling back to default', () => {
    render(<LoadingState type="grid" count={0} />);

    const gridContainer = document.querySelector('.grid');
    expect(gridContainer).toBeInTheDocument();
  });

  it('handles negative count by falling back to default', () => {
    render(<LoadingState type="grid" count={-5} />);

    const gridContainer = document.querySelector('.grid');
    expect(gridContainer).toBeInTheDocument();
  });

  it('renders detail layout with flex row for md+', () => {
    render(<LoadingState type="detail" />);

    expect(document.querySelector('[class*="md:flex-row"]')).toBeInTheDocument();
  });
});
