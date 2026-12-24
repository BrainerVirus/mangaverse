import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { PageContainer } from '../components/page-container.js';

describe('PageContainer', () => {
  it('frames wide pages at 1600px, left-aligned, with the shared padding', () => {
    const { container } = render(<PageContainer>content</PageContainer>);
    const frame = container.firstElementChild as HTMLElement;
    expect(frame).toHaveAttribute('data-page-container', 'wide');
    // DESIGN.md §4/§6: gutters follow the 600/1100 screen classes, not Tailwind's lg edge.
    expect(frame).toHaveClass(
      'max-w-400',
      'px-4',
      'py-4',
      'tablet:px-6',
      'tablet:py-6',
      'desktop:px-8',
      'desktop:py-8',
    );
    expect(frame).not.toHaveClass('mx-auto');
  });

  it('gives a page under a full-width poster a 48px desktop gutter', () => {
    const { container } = render(<PageContainer variant="poster">content</PageContainer>);
    expect(container.firstElementChild).toHaveClass('max-w-400', 'tablet:px-6', 'desktop:px-12');
    expect(container.firstElementChild).not.toHaveClass('desktop:px-8');
  });

  it('narrows the read variant to 768px, left-aligned, so titles share one left edge', () => {
    const { container } = render(<PageContainer variant="read">content</PageContainer>);
    const frame = container.firstElementChild as HTMLElement;
    expect(frame).toHaveClass('max-w-3xl', 'px-4', 'tablet:px-6', 'desktop:px-8');
    expect(frame).not.toHaveClass('mx-auto');
  });

  it('centers a read column only when requested', () => {
    const { container } = render(
      <PageContainer variant="read" align="center">
        content
      </PageContainer>,
    );
    expect(container.firstElementChild).toHaveClass('max-w-3xl', 'mx-auto');
  });

  it('lets a caller narrow the column further', () => {
    const { container } = render(
      <PageContainer variant="read" className="max-w-5xl">
        content
      </PageContainer>,
    );
    const frame = container.firstElementChild as HTMLElement;
    expect(frame).toHaveClass('max-w-5xl');
    expect(frame).not.toHaveClass('max-w-3xl');
  });
});
