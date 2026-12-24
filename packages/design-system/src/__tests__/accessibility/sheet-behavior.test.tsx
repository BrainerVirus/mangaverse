import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '../../components/ui/sheet.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select.js';

type SheetContentProps = React.ComponentProps<typeof SheetContent>;

/** A sheet opened by a plain button, the way every app consumer drives it. */
function Harness({
  title = 'Filters',
  content,
  onOpenChange,
  children,
}: {
  title?: string;
  content?: Partial<SheetContentProps>;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange?.(next);
      }}
    >
      <button type="button" onClick={() => setOpen(true)}>
        Open {title}
      </button>
      <SheetContent {...content}>
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{title} description</SheetDescription>
        </SheetHeader>
        <button type="button">{title} action</button>
        {children}
      </SheetContent>
    </Sheet>
  );
}

/**
 * Two sheets stacked the way the app stacks layers: the second is a sibling
 * (glass never nests inside glass), opened from a button inside the first.
 */
function Stacked() {
  const [outer, setOuter] = useState(false);
  const [inner, setInner] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOuter(true)}>
        Open Reader chrome
      </button>
      <Sheet open={outer} onOpenChange={setOuter}>
        <SheetContent side="left">
          <SheetTitle>Reader chrome</SheetTitle>
          <button type="button" onClick={() => setInner(true)}>
            Open Reader settings
          </button>
        </SheetContent>
      </Sheet>
      <Sheet open={inner} onOpenChange={setInner}>
        <SheetContent>
          <SheetTitle>Reader settings</SheetTitle>
          <button type="button">Left to right</button>
        </SheetContent>
      </Sheet>
    </>
  );
}

const html = () => document.documentElement;

describe('Sheet behavior parity', () => {
  afterEach(cleanup);

  it('Given a select open inside the sheet, When Escape is pressed, Then only the select closes, and a second Escape closes the sheet', async () => {
    const user = userEvent.setup();
    const onEscapeKeyDown = vi.fn<(event: KeyboardEvent) => void>();
    render(
      <Harness content={{ onEscapeKeyDown }}>
        <Select defaultValue="all">
          <SelectTrigger aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="reading">Reading</SelectItem>
          </SelectContent>
        </Select>
      </Harness>,
    );

    await user.click(screen.getByRole('button', { name: 'Open Filters' }));
    const sheet = screen.getByRole('dialog', { name: 'Filters' });
    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(sheet).toBeInTheDocument();
    expect(onEscapeKeyDown).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');

    expect(onEscapeKeyDown).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('Given a sheet opened from inside a sheet, When Escape is pressed, Then the top sheet closes first and focus returns to its opener', async () => {
    const user = userEvent.setup();
    render(<Stacked />);

    await user.click(screen.getByRole('button', { name: 'Open Reader chrome' }));
    const opener = screen.getByRole('button', { name: 'Open Reader settings' });
    await user.click(opener);
    expect(screen.getByRole('dialog', { name: 'Reader settings' })).toBeInTheDocument();

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Reader settings' })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('dialog', { name: 'Reader chrome' })).toBeInTheDocument();
    await waitFor(() => expect(opener).toHaveFocus());

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Open Reader chrome' })).toHaveFocus();
  });

  it('Given an Escape handler that prevents default, When Escape is pressed, Then the sheet stays open', async () => {
    const user = userEvent.setup();
    render(<Harness content={{ onEscapeKeyDown: (event) => event.preventDefault() }} />);

    await user.click(screen.getByRole('button', { name: 'Open Filters' }));
    await user.keyboard('{Escape}');

    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeInTheDocument();
  });

  it('Given an open sheet, When Tab runs past the last control, Then focus wraps inside the sheet', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Open Filters' }));
    const first = screen.getByRole('button', { name: 'Filters action' });
    await waitFor(() => expect(first).toHaveFocus());

    await user.tab();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    await user.tab();
    expect(first).toHaveFocus();
  });

  it('Given no close-focus handler, When the Close button closes the sheet, Then focus returns to the opener', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const opener = screen.getByRole('button', { name: 'Open Filters' });
    await user.click(opener);
    await user.click(screen.getByRole('button', { name: 'Close' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(opener).toHaveFocus();
  });

  it('Given onCloseAutoFocus that prevents default and moves focus, When the sheet closes, Then focus stays where the handler put it', async () => {
    const user = userEvent.setup();
    const onCloseAutoFocus = vi.fn<(event: { preventDefault: () => void }) => void>((event) => {
      event.preventDefault();
      document.getElementById('settings-button')?.focus();
    });
    render(
      <>
        <button type="button" id="settings-button">
          Settings
        </button>
        <Harness content={{ onCloseAutoFocus }} />
      </>,
    );

    await user.click(screen.getByRole('button', { name: 'Open Filters' }));
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onCloseAutoFocus).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus();
  });

  it('Given onCloseAutoFocus that prevents default only, When the sheet closes, Then focus does not move to the opener', async () => {
    const user = userEvent.setup();
    render(<Harness content={{ onCloseAutoFocus: (event) => event.preventDefault() }} />);

    const opener = screen.getByRole('button', { name: 'Open Filters' });
    await user.click(opener);
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(opener).not.toHaveFocus();
    // Where Radix leaves it once the focused sheet is gone, with no tabindex left behind.
    expect(document.activeElement).toBe(document.body);
    expect(document.body).not.toHaveAttribute('tabindex');
  });

  it('Given onCloseAutoFocus that does not prevent default, When the sheet closes, Then focus returns to the opener', async () => {
    const user = userEvent.setup();
    const onCloseAutoFocus = vi.fn<(event: { preventDefault: () => void }) => void>();
    render(<Harness content={{ onCloseAutoFocus }} />);

    const opener = screen.getByRole('button', { name: 'Open Filters' });
    await user.click(opener);
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onCloseAutoFocus).toHaveBeenCalled();
    expect(opener).toHaveFocus();
  });

  it('Given a sheet and a sheet inside it, When they open and close, Then the page scroll stays locked until the last one closes and is restored after', async () => {
    const user = userEvent.setup();
    html().style.overflow = 'auto';
    try {
      render(<Stacked />);

      await user.click(screen.getByRole('button', { name: 'Open Reader chrome' }));
      await waitFor(() => expect(html().style.overflow).toBe('hidden'));
      await user.click(screen.getByRole('button', { name: 'Open Reader settings' }));
      await waitFor(() =>
        expect(screen.getByRole('dialog', { name: 'Reader settings' })).toBeInTheDocument(),
      );

      await user.keyboard('{Escape}');
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Reader settings' })).not.toBeInTheDocument(),
      );
      expect(html().style.overflow).toBe('hidden');

      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(html().style.overflow).toBe('auto');
    } finally {
      html().style.removeProperty('overflow');
    }
  });

  it('Given an open sheet, When the overlay is pressed, Then it closes, and a press inside keeps it open', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(<Harness onOpenChange={onOpenChange} />);

    await user.click(screen.getByRole('button', { name: 'Open Filters' }));
    await user.click(screen.getByRole('button', { name: 'Filters action' }));
    await user.click(screen.getByText('Filters description'));
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);

    const overlay = document.body.querySelector<HTMLElement>('.glass-scrim');
    expect(overlay).not.toBeNull();
    await user.click(overlay!);

    expect(onOpenChange).toHaveBeenCalledWith(false);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it.each([
    ['top', ['below-title-bar', 'inset-x-0', 'data-open:slide-in-from-top'], 'rounded-b-glass'],
    ['bottom', ['inset-x-0', 'bottom-0', 'data-open:slide-in-from-bottom'], 'rounded-t-glass'],
    ['left', ['below-title-bar', 'left-0', 'data-open:slide-in-from-left'], 'rounded-r-glass'],
    ['right', ['below-title-bar', 'right-0', 'data-open:slide-in-from-right'], 'rounded-l-glass'],
  ] as const)(
    'Given side="%s", When the sheet opens, Then it keeps its edge, slide and glass radius classes',
    async (side, popupClasses, radius) => {
      render(
        <Sheet open>
          <SheetContent side={side}>
            <SheetTitle>Edge</SheetTitle>
          </SheetContent>
        </Sheet>,
      );

      const dialog = screen.getByRole('dialog', { name: 'Edge' });
      expect(dialog).toHaveClass('fixed', 'z-50', 'overflow-y-auto', ...popupClasses);
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(dialog).toHaveAttribute('data-open');
      const panel = dialog.querySelector(
        side === 'bottom' ? '[data-sheet-surface="solid"]' : '[data-glass-tier="thick"]',
      );
      expect(panel).toHaveClass(radius, 'flex-col', 'gap-4');
      expect(dialog.querySelector('.safe-area-bottom')).toHaveAttribute('aria-hidden', 'true');
    },
  );

  it('Given surface="glass", When the sheet opens, Then the CSS slide is off and the panel is square for the measured tween', () => {
    render(
      <Sheet open>
        <SheetContent surface="glass" side="right">
          <SheetTitle>Glass</SheetTitle>
        </SheetContent>
      </Sheet>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Glass' });
    expect(dialog).toHaveClass(
      'data-open:animate-none',
      'data-closed:animate-none',
      'border-0',
      'transition-none',
    );
    const panel = dialog.querySelector('[data-glass-tier="thick"]');
    expect(panel).toHaveClass('rounded-none');
    expect(panel).not.toHaveClass('rounded-l-glass');
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('text-foreground');
  });

  it('Given a ref on the content, When the sheet opens, Then it points at the dialog element', () => {
    const ref = { current: null as HTMLDivElement | null };
    render(
      <Sheet open>
        <SheetContent ref={ref}>
          <SheetTitle>Ref</SheetTitle>
        </SheetContent>
      </Sheet>,
    );

    expect(ref.current).toBe(screen.getByRole('dialog', { name: 'Ref' }));
  });

  it('Given modal={false}, When the page is pressed, Then it answers and the sheet stays until its own Escape', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    const onPage = vi.fn<() => void>();
    const view = (open: boolean) => (
      <>
        <button type="button" onClick={onPage}>
          Page action
        </button>
        <Sheet modal={false} open={open} onOpenChange={(next) => onOpenChange(next)}>
          <SheetContent>
            <SheetTitle>Beside</SheetTitle>
          </SheetContent>
        </Sheet>
      </>
    );
    const { rerender } = render(view(false));
    rerender(view(true));

    const dialog = await screen.findByRole('dialog', { name: 'Beside' });
    expect(dialog).not.toHaveAttribute('aria-modal', 'true');
    expect(document.querySelector('.glass-scrim')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Page action' }));
    expect(onPage).toHaveBeenCalledOnce();
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onOpenChange).not.toHaveBeenCalled();
    dialog.focus();
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });
});
