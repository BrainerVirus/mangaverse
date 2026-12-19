/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { activateLocale } from '@/i18n/runtime';
import type { OfflineSummary } from '@/features/downloads/offline-summary.js';
import { OfflineBadge } from '../OfflineBadge.js';

const summary = (overrides: Partial<OfflineSummary> = {}): OfflineSummary => ({
  state: 'partial',
  offlineChapters: 3,
  totalChapters: 12,
  failedChapters: 0,
  ...overrides,
});

describe('OfflineBadge', () => {
  afterEach(async () => {
    await activateLocale('en');
  });

  it('Given every chapter is offline, Then it reads Offline with a Download glyph and count label', () => {
    render(
      <OfflineBadge
        summary={summary({ state: 'complete', offlineChapters: 12, totalChapters: 12 })}
      />,
    );

    const badge = screen.getByText('Offline');
    expect(badge.tagName).toBe('SPAN');
    expect(badge).toHaveAttribute('aria-label', '12 of 12 chapters offline');
    expect(badge).toHaveAttribute('title', '12 of 12 chapters offline');
    expect(badge).toHaveClass('bg-primary-soft', 'text-foreground');
    const glyph = badge.querySelector('svg');
    expect(glyph).not.toBeNull();
    expect(glyph).toHaveAttribute('aria-hidden', 'true');
  });

  it('Given a partial title, Then it reads 3/12 offline with an accessible chapter count', () => {
    render(<OfflineBadge summary={summary()} />);

    const badge = screen.getByText('3/12 offline');
    expect(badge).toHaveAttribute('aria-label', '3 of 12 chapters offline');
    expect(badge).toHaveAttribute('title', '3 of 12 chapters offline');
  });

  it('Given one chapter total, Then the accessible count uses the singular chapter wording', () => {
    render(
      <OfflineBadge
        summary={summary({ state: 'complete', offlineChapters: 1, totalChapters: 1 })}
      />,
    );

    expect(screen.getByText('Offline')).toHaveAttribute('aria-label', '1 of 1 chapter offline');
  });

  it.each([
    ['none', summary({ state: 'none', offlineChapters: 0 })],
    ['unavailable', summary({ state: 'unavailable', offlineChapters: 0, totalChapters: 0 })],
    ['undefined', undefined],
  ])('Given %s, Then it renders nothing', (_label, value) => {
    const { container } = render(<OfflineBadge summary={value} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('supports an inline span in meta rows and a metadata text size', () => {
    render(<OfflineBadge summary={summary()} as="span" size="meta" />);

    const badge = screen.getByText('3/12 offline');
    expect(badge.tagName).toBe('SPAN');
    expect(badge).toHaveClass('type-meta');
  });

  it('renders localized Spanish copy and plural wording', async () => {
    await activateLocale('es');
    const { unmount } = render(<OfflineBadge summary={summary()} />);
    expect(screen.getByText('3/12 sin conexión')).toHaveAttribute(
      'aria-label',
      '3 de 12 capítulos sin conexión',
    );
    unmount();

    render(
      <OfflineBadge
        summary={summary({ state: 'complete', offlineChapters: 1, totalChapters: 1 })}
      />,
    );
    expect(screen.getByText('Sin conexión')).toHaveAttribute(
      'aria-label',
      '1 de 1 capítulo sin conexión',
    );
  });
});
