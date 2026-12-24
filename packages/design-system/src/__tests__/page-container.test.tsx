import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { PageContainer } from '../components/page-container.js';

describe('PageContainer', () => {
  it('frames a page with the shared padding and no widest size', () => {
    const { container } = render(<PageContainer>content</PageContainer>);
    const frame = container.firstElementChild as HTMLElement;
    expect(frame).toHaveAttribute('data-page-container', 'wide');
    // DESIGN.md §4/§6: gutters follow the 600/1100 screen classes, not Tailwind's lg edge.
    expect(frame).toHaveClass(
      'px-4',
      'py-4',
      'tablet:px-6',
      'tablet:py-6',
      'desktop:px-8',
      'desktop:py-8',
    );
    // DESIGN.md §6: a page uses the whole window at every width.
    expect(frame.className).not.toMatch(/max-w-|mx-auto/);
  });

  it('gives a page under a full-width poster a 48px desktop gutter', () => {
    const { container } = render(<PageContainer variant="poster">content</PageContainer>);
    expect(container.firstElementChild).toHaveClass('tablet:px-6', 'desktop:px-12');
    expect(container.firstElementChild).not.toHaveClass('desktop:px-8');
  });

  it('gives settings and forms the same frame, so titles share one left edge', () => {
    const { container } = render(<PageContainer variant="read">content</PageContainer>);
    const frame = container.firstElementChild as HTMLElement;
    expect(frame).toHaveClass('px-4', 'tablet:px-6', 'desktop:px-8');
    expect(frame.className).not.toMatch(/max-w-|mx-auto/);
  });
});
