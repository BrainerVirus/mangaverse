import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Badge } from '../components/ui/badge.js';

describe('Badge', () => {
  it('uses the metadata role without the default badge type styles', () => {
    render(
      <Badge size="meta" variant="secondary">
        3 items
      </Badge>,
    );

    const badge = screen.getByText('3 items');
    expect(badge).toHaveClass('type-meta');
    expect(badge).not.toHaveClass('text-xs');
    expect(badge).not.toHaveClass('font-semibold');
  });

  it('renders a div by default', () => {
    render(<Badge>Ongoing</Badge>);

    expect(screen.getByText('Ongoing').tagName).toBe('DIV');
  });

  it('renders a span with the same classes when asked, so it can sit inside a button', () => {
    render(
      <>
        <Badge variant="outline">Block</Badge>
        <button type="button">
          Hanko Pop{' '}
          <Badge as="span" variant="outline">
            Inline
          </Badge>
        </button>
      </>,
    );

    const block = screen.getByText('Block');
    const inline = screen.getByText('Inline');
    expect(inline.tagName).toBe('SPAN');
    expect(inline.parentElement?.tagName).toBe('BUTTON');
    expect(inline.className).toBe(block.className);
  });
});
