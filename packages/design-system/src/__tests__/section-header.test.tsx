import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SectionHeader, SectionHeaderSkeleton } from '../components/section-header.js';

afterEach(() => {
  cleanup();
});

it('renders an h2 heading with a count and a trailing action', () => {
  render(
    <SectionHeader
      id="continue"
      title="Continue reading"
      count={12}
      action={<button type="button">See all</button>}
    />,
  );
  const heading = screen.getByRole('heading', { level: 2, name: 'Continue reading' });
  expect(heading).toHaveClass('type-heading');
  expect(heading).toHaveAttribute('id', 'continue');
  expect(screen.getByText('12')).toHaveClass('type-meta', 'tabular-nums');
  expect(screen.getByRole('button', { name: 'See all' }).parentElement).toHaveAttribute(
    'data-slot',
    'section-header-action',
  );
});

it('drops the count and the action slot when they are not given, and takes an h3', () => {
  const { container } = render(<SectionHeader title="Related" level={3} />);
  expect(screen.getByRole('heading', { level: 3, name: 'Related' })).toBeInTheDocument();
  expect(container.querySelector('[data-slot="section-header-action"]')).toBeNull();
  expect(container.querySelector('.type-meta')).toBeNull();
});

it('keeps the loaded row height in its skeleton, hidden from assistive technology', () => {
  const { container } = render(
    <>
      <SectionHeader title="Trending" action={<button type="button">See all</button>} />
      <SectionHeaderSkeleton action />
    </>,
  );
  const header = container.querySelector('[data-slot="section-header"]');
  const skeleton = container.querySelector('[data-slot="section-header-skeleton"]');
  expect(header).toHaveClass('min-h-11');
  expect(skeleton).toHaveClass('min-h-11');
  expect(skeleton).toHaveAttribute('aria-hidden', 'true');
  expect(skeleton?.children).toHaveLength(2);
});
