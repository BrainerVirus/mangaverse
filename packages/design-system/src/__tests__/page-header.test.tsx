import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  PageHeader,
  PageHeaderAccessoryProvider,
  PageHeaderBackProvider,
  type PageHeaderProps,
} from '../components/page-header.js';

function renderHeader(props: Partial<PageHeaderProps> = {}) {
  return render(
    <PageHeader
      title="Library"
      description="Your saved manga, comics, and webtoons"
      actions={<button type="button">Compact</button>}
      {...props}
    />,
  );
}

describe('PageHeader', () => {
  it('switches to the actions row from its own container width, not the viewport', () => {
    // Regression: at 844×390 with 44 px side insets and the rail expanded the library
    // column is 472 px, while title + search + layout toggle need ~531 px. A viewport
    // `sm:` row would not help a wide window whose main column is narrow.
    const { container } = renderHeader();
    const header = container.firstElementChild as HTMLElement;
    expect(header).toHaveAttribute('data-page-header');
    expect(header).toHaveClass('@container');

    const row = header.firstElementChild as HTMLElement;
    expect(row).toHaveClass('flex-col', '@xl:flex-row', '@xl:flex-wrap');
    expect(row.className).not.toMatch(/\bsm:/);

    const actions = screen.getByRole('button', { name: 'Compact' }).parentElement as HTMLElement;
    // Actions keep their own width and wrap at every size, never a stretched stack.
    expect(actions).toHaveClass('flex', 'flex-wrap');
    expect(actions).not.toHaveClass('flex-col');
  });

  it('keeps the container contract when an unbreakable title is longer than the column', () => {
    const longTitle = 'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen';
    const { container } = renderHeader({
      title: longTitle,
      description: 'Gespeicherte Serien, sortiert nach zuletzt gelesen.',
    });
    const header = container.firstElementChild as HTMLElement;
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent(longTitle);
    // A fixed line keeps the long title from widening the header past its column,
    // and `min-w-0` lets the flex item shrink below a long unbreakable word while
    // `break-words` wraps the word itself instead of overflowing.
    expect(heading.className).not.toMatch(/\b(truncate|whitespace-nowrap)\b/);
    expect(heading).toHaveClass('min-w-0', 'break-words');
    expect(header).toHaveClass('@container');
    expect(header.firstElementChild).toHaveClass('@xl:flex-wrap');
    expect(header.firstElementChild?.firstElementChild).toHaveClass('min-w-0');
  });

  it('renders the count badge in the quiet soft style, including a zero count', () => {
    render(<PageHeader title="Library" count={0} countLabel="titles" />);
    const badge = screen.getByText('0 titles');
    expect(badge).toHaveClass('bg-primary-soft', 'text-foreground', 'border-transparent');
    expect(badge).not.toHaveClass('bg-secondary');
  });

  it('lets an uncounted title fill its column and keeps a count badge beside a counted title', () => {
    const { rerender } = render(<PageHeader title="Detail" />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveClass('flex-1');

    rerender(<PageHeader title="Library" count={3} />);
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveClass('flex-1');
  });

  it('renders a round chevron back control on the same line as the title and a meta row under the description', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn<() => void>();
    renderHeader({
      back: { label: 'Back to library', onClick: onBack },
      meta: <span>In library</span>,
    });

    const back = screen.getByRole('button', { name: 'Back to library' });
    const heading = screen.getByRole('heading', { level: 1 });
    expect(back).toBeVisible();
    expect(back).toHaveAttribute('data-page-back');
    expect(back).toHaveClass('size-11', 'rounded-full');
    // The round chevron sits in the same flex row as the heading rather than stacked above it.
    expect(back.parentElement).toContainElement(heading);
    expect(screen.getByText('In library')).toBeVisible();
    await user.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('inherits a back control from PageHeaderBackProvider and lets an explicit prop override it', async () => {
    const user = userEvent.setup();
    const onInherited = vi.fn<() => void>();
    const onExplicit = vi.fn<() => void>();
    const { rerender } = render(
      <PageHeaderBackProvider
        value={{ label: 'All settings', onClick: onInherited, className: 'tablet:hidden' }}
      >
        <PageHeader title="App settings" />
      </PageHeaderBackProvider>,
    );

    const inherited = screen.getByRole('button', { name: 'All settings' });
    expect(inherited).toHaveClass('size-11', 'rounded-full', 'tablet:hidden');
    await user.click(inherited);
    expect(onInherited).toHaveBeenCalledTimes(1);

    rerender(
      <PageHeaderBackProvider value={{ label: 'All settings', onClick: onInherited }}>
        <PageHeader title="Reader" back={{ label: 'Back to chapter', onClick: onExplicit }} />
      </PageHeaderBackProvider>,
    );

    expect(screen.queryByRole('button', { name: 'All settings' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Back to chapter' }));
    expect(onExplicit).toHaveBeenCalledTimes(1);
    expect(onInherited).toHaveBeenCalledTimes(1);
  });

  it('keeps the container contract and logical layout in RTL', () => {
    const { container } = render(
      <div dir="rtl" lang="ar">
        <PageHeader
          title="مكتبة المانغا والقصص المصورة المحفوظة"
          description="عناوينك المحفوظة، مرتبة حسب آخر قراءة."
          actions={<button type="button">مدمج</button>}
        />
      </div>,
    );
    const header = container.querySelector('[data-page-header]') as HTMLElement;
    expect(header).toHaveClass('@container');
    expect(header.firstElementChild).toHaveClass('@xl:flex-row', '@xl:flex-wrap');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('مكتبة المانغا');
    expect(screen.getByRole('button', { name: 'مدمج' })).toBeVisible();
    // Physical-direction utilities would pin the row to LTR geometry.
    expect(header.className).not.toMatch(/(^|\s)(ml|mr|pl|pr|left|right)-/);
  });

  it('Given a page that opens with art, Then the title and the actions sit on solid discs and the rest steps aside', () => {
    render(
      <PageHeaderAccessoryProvider value={<span>Offline</span>}>
        <PageHeader
          title="Discover"
          description="Browse"
          count={3}
          countLabel="titles"
          actions={<button type="button">Search</button>}
          overArt
        />
      </PageHeaderAccessoryProvider>,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveClass('art-disc', 'h-11');
    expect(screen.getByText('Offline').parentElement).toHaveClass('bg-background');
    expect(screen.queryByText('Browse')).toBeNull();
    expect(screen.queryByText('3 titles')).toBeNull();
    // The row lets touches through to the art; its controls take them back.
    expect(screen.getByRole('button', { name: 'Search' }).parentElement).toHaveClass(
      'pointer-events-auto',
    );
  });

  it('Given an inline header, Then title, note and actions share one row of a fixed height', () => {
    const { container } = renderHeader({ inline: true });
    const header = container.firstElementChild as HTMLElement;
    expect(header).toHaveClass('h-11', 'items-center');
    const title = screen.getByRole('heading', { level: 1 });
    // The note shrinks and wraps with the title, never into the actions.
    expect(title.parentElement).toBe(
      screen.getByText('Your saved manga, comics, and webtoons').parentElement,
    );
    expect(title.parentElement).toHaveClass('min-w-0', 'flex-1', 'flex-wrap');
    expect(title.parentElement?.parentElement).toBe(header);
    expect(screen.getByRole('button', { name: 'Compact' })).toBeVisible();
  });

  it('Given a reserved count, Then its room is there before the count without adding any text', () => {
    const { container, rerender } = render(
      <PageHeader title="Search" countReserve="888 results" />,
    );
    const header = container.querySelector('[data-page-header]') as HTMLElement;
    const reserve = header.querySelector('[data-reserve="888 results"]');
    expect(reserve).toHaveClass('invisible', 'tablet:hidden');
    expect(reserve).toHaveAttribute('aria-hidden', 'true');
    expect(header).toHaveTextContent(/^Search$/);

    rerender(
      <PageHeader title="Search" countReserve="888 results" count={12} countLabel="results" />,
    );
    expect(header.querySelector('[data-reserve]')).toBe(reserve);
    expect(screen.getByText('12 results').parentElement).toBe(reserve?.parentElement);
  });
});
