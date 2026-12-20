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

  it('draws caution as an ink outline on the surface with its required leading glyph, not the primary stamp', () => {
    render(
      <Badge variant="caution" icon={<svg data-testid="glyph" aria-hidden="true" />}>
        Suggestive
      </Badge>,
    );

    const badge = screen.getByText('Suggestive');
    expect(badge).toHaveClass('bg-surface', 'text-foreground', 'border-edge', 'gap-1.5');
    expect(badge).not.toHaveClass('bg-primary');
    expect(badge).not.toHaveClass('bg-destructive');
    // The glyph leads the text.
    expect(badge.firstElementChild).toBe(screen.getByTestId('glyph'));
  });

  it('draws success as status ink on the surface, never colour alone without its label or glyph', () => {
    render(
      <Badge variant="success" icon={<svg data-testid="download-glyph" aria-hidden="true" />}>
        Offline
      </Badge>,
    );

    const badge = screen.getByText('Offline');
    expect(badge).toHaveClass('bg-surface', 'text-success', 'border-edge', 'gap-1.5');
    expect(badge).not.toHaveClass('bg-primary');
    expect(badge.firstElementChild).toBe(screen.getByTestId('download-glyph'));
  });

  it('requires the glyph on a caution badge by type', () => {
    // @ts-expect-error -- a caution badge without `icon` would rely on colour alone.
    render(<Badge variant="caution">Suggestive</Badge>);
    expect(screen.getByText('Suggestive')).toBeInTheDocument();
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
