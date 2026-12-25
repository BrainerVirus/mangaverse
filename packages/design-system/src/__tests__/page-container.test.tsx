import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { PageContainer } from '../components/page-container.js';

describe('PageContainer', () => {
  it('frames a page with the shared padding and cap', () => {
    const { container } = render(<PageContainer>content</PageContainer>);
    const frame = container.firstElementChild as HTMLElement;
    expect(frame).toHaveAttribute('data-page-container', 'wide');
    // DESIGN.md §6: `page-frame` holds the gutters and the one widest size.
    expect(frame).toHaveClass('page-frame', 'py-4', 'tablet:py-6', 'desktop:py-8');
    expect(frame.className).not.toMatch(/max-w-|mx-auto|px-/);
  });

  it('gives a page under a full-width poster a 48px desktop gutter', () => {
    const { container } = render(<PageContainer variant="poster">content</PageContainer>);
    // The stylesheet widens the gutter for `[data-page-container="poster"]`.
    expect(container.firstElementChild).toHaveAttribute('data-page-container', 'poster');
    expect(container.firstElementChild).toHaveClass('page-frame');
  });

  it('gives settings and forms the same frame, so titles share one left edge', () => {
    const { container } = render(<PageContainer variant="read">content</PageContainer>);
    const frame = container.firstElementChild as HTMLElement;
    expect(frame).toHaveClass('page-frame');
    expect(frame.className).not.toMatch(/max-w-|mx-auto/);
  });

  it('gives a page only the room its columns fill, so a short list keeps a compact row', () => {
    const { container } = render(
      <>
        <PageContainer variant="read">one</PageContainer>
        <PageContainer variant="read" columns={2}>
          two
        </PageContainer>
        <PageContainer variant="read" columns={3}>
          three
        </PageContainer>
        <PageContainer>wide</PageContainer>
      </>,
    );
    const rooms = Array.from(container.children, (frame) =>
      [...frame.classList].filter((name) => name.startsWith('page-room')),
    );
    expect(rooms).toEqual([['page-room-compact'], ['page-room-pair'], [], []]);
  });
});
