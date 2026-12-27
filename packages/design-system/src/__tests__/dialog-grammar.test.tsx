import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const dragSpies = vi.hoisted(() => ({
  kill: vi.fn<() => void>(),
  createDrawerDrag: vi.fn<(...args: unknown[]) => Promise<{ kill: () => void }>>(),
}));

vi.mock('../motion/shell/drawer-drag.js', () => ({
  createDrawerDrag: (...args: unknown[]) => dragSpies.createDrawerDrag(...args),
}));

import { Button } from '../components/ui/button.js';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  type DialogPresentation,
  type DialogSize,
} from '../components/ui/dialog.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select.js';

const originalMatchMedia = window.matchMedia;
const originalGetAnimations = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'getAnimations',
);

/** Answers the phone query (`max-width: 599.98px`) as a 390px screen would; nothing else matches. */
function stubPhone(): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string): MediaQueryList =>
      ({
        matches: query.includes('max-width: 599.98px'),
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  });
}

afterEach(() => {
  dragSpies.createDrawerDrag.mockReset();
  dragSpies.createDrawerDrag.mockResolvedValue({ kill: dragSpies.kill });
  dragSpies.kill.mockReset();
  vi.restoreAllMocks();
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: originalMatchMedia,
  });
  if (originalGetAnimations === undefined) {
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations');
  } else {
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', originalGetAnimations);
  }
});

dragSpies.createDrawerDrag.mockResolvedValue({ kill: dragSpies.kill });

const scrim = () => document.querySelector<HTMLElement>('[data-slot="dialog-backdrop"]')!;

function Confirmation({
  onOpenChange,
  presentation,
  closeButton,
}: {
  onOpenChange?: (open: boolean) => void;
  presentation?: DialogPresentation;
  closeButton?: boolean;
}) {
  return (
    <Dialog
      {...(onOpenChange !== undefined ? { onOpenChange } : {})}
      {...(presentation !== undefined ? { presentation } : {})}
    >
      <DialogTrigger render={<Button variant="destructive" />}>Remove titles</DialogTrigger>
      <DialogContent
        role="alertdialog"
        size="sm"
        {...(closeButton !== undefined ? { closeButton } : {})}
      >
        <DialogHeader>
          <DialogTitle>Remove 3 titles?</DialogTitle>
          <DialogDescription>Their progress leaves this device.</DialogDescription>
        </DialogHeader>
        <label>
          <input type="checkbox" /> Also forget their categories
        </label>
        <DialogFooter>
          <Button variant="outline">Cancel</Button>
          <Button variant="destructive">Remove 3 titles</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SizedForm({
  size,
  presentation,
  children,
}: {
  size?: DialogSize;
  presentation?: DialogPresentation;
  children?: React.ReactNode;
}) {
  return (
    <Dialog {...(presentation !== undefined ? { presentation } : {})}>
      <DialogTrigger render={<Button variant="outline" />}>Save search</DialogTrigger>
      <DialogContent {...(size !== undefined ? { size } : {})}>
        <DialogHeader>
          <DialogTitle>Save search</DialogTitle>
          <DialogDescription>Name it to find it again.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <input aria-label="Name" />
          {children}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline">Cancel</Button>
          <Button>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

describe('Alertdialog defaults (DESIGN.md §7.4 destructive rule)', () => {
  it('Given role="alertdialog" and nothing else, When the scrim is pressed, Then it stays open and nothing is reported', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(<Confirmation onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole('button', { name: 'Remove titles' }));
    await screen.findByRole('alertdialog', { name: 'Remove 3 titles?' });

    await user.click(scrim());

    expect(screen.getByRole('alertdialog', { name: 'Remove 3 titles?' })).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it('Given an open alertdialog, When Escape is pressed, Then it cancels and focus returns to the trigger', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(<Confirmation onOpenChange={onOpenChange} />);
    const trigger = screen.getByRole('button', { name: 'Remove titles' });
    await user.click(trigger);
    await screen.findByRole('alertdialog');

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('Given a focusable control above the footer, When the alertdialog opens, Then focus starts on Cancel', async () => {
    const user = userEvent.setup();
    render(<Confirmation />);
    await user.click(screen.getByRole('button', { name: 'Remove titles' }));
    const alert = await screen.findByRole('alertdialog');

    await waitFor(() =>
      expect(within(alert).getByRole('button', { name: 'Cancel' })).toHaveFocus(),
    );
  });

  it('Given closeButton is asked for, When an alertdialog renders, Then it still has no close button', async () => {
    const user = userEvent.setup();
    render(<Confirmation closeButton />);
    await user.click(screen.getByRole('button', { name: 'Remove titles' }));
    const alert = await screen.findByRole('alertdialog');

    expect(within(alert).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
  });

  it('Given presentation="auto" on a phone, When an alertdialog opens, Then it stays a centred dialog with no drag handle', async () => {
    stubPhone();
    const user = userEvent.setup();
    render(<Confirmation presentation="auto" />);
    await user.click(screen.getByRole('button', { name: 'Remove titles' }));
    const alert = await screen.findByRole('alertdialog');

    expect(alert).not.toHaveAttribute('data-dialog-presentation');
    expect(alert.querySelector('[data-drawer-handle]')).toBeNull();
    await user.click(scrim());
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('Given an explicit initialFocus, When the alertdialog opens, Then the caller wins', async () => {
    const user = userEvent.setup();
    function Explicit() {
      const target = React.useRef<HTMLButtonElement>(null);
      return (
        <Dialog>
          <DialogTrigger render={<Button />}>Open</DialogTrigger>
          <DialogContent role="alertdialog" size="sm" initialFocus={target}>
            <DialogTitle>Sign out everywhere?</DialogTitle>
            <DialogDescription>Every device signs out.</DialogDescription>
            <DialogFooter>
              <Button variant="outline">Cancel</Button>
              <Button ref={target}>Sign out</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      );
    }
    render(<Explicit />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign out' })).toHaveFocus());
  });
});

describe('Press dismissal (DESIGN.md §5: input never waits for motion)', () => {
  it('Given an open dialog, When the scrim is pressed, Then the dialog and scrim are marked to leave without an exit', async () => {
    const user = userEvent.setup();
    render(<SizedForm size="md" />);
    await user.click(screen.getByRole('button', { name: 'Save search' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save search' });
    const backdrop = scrim();
    expect(dialog).not.toHaveAttribute('data-press-dismissed');

    await user.click(backdrop);

    expect(dialog).toHaveAttribute('data-press-dismissed');
    expect(backdrop).toHaveAttribute('data-press-dismissed');
    expect(dialog).toHaveClass('data-closed:data-press-dismissed:animate-none!');
  });

  it('Given an open dialog, When Escape closes it, Then it keeps its exit motion', async () => {
    const user = userEvent.setup();
    render(<SizedForm size="md" />);
    await user.click(screen.getByRole('button', { name: 'Save search' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save search' });

    await user.keyboard('{Escape}');

    expect(dialog).not.toHaveAttribute('data-press-dismissed');
  });
});

describe('Dialog sizes and the close button (proposal §3.4)', () => {
  it.each([
    ['sm', 'max-w-100'],
    ['md', 'max-w-lg'],
    ['lg', 'max-w-2xl'],
    ['xl', 'max-w-4xl'],
  ] as const)('Given size="%s", When it opens, Then the dialog caps at %s', async (size, width) => {
    const user = userEvent.setup();
    render(<SizedForm size={size} />);
    await user.click(screen.getByRole('button', { name: 'Save search' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save search' });

    expect(dialog).toHaveAttribute('data-size', size);
    expect(dialog).toHaveClass(width);
  });

  it('Given a sized dialog, When the close button is pressed, Then it closes and focus returns to the trigger', async () => {
    const user = userEvent.setup();
    render(<SizedForm size="md" />);
    const trigger = screen.getByRole('button', { name: 'Save search' });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Save search' });
    // Focus starts on the first field, not on the close button at top-end.
    await waitFor(() =>
      expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveFocus(),
    );

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('Given a sized dialog, When it opens, Then the header leaves room for the close button and the body owns the scroll', async () => {
    const user = userEvent.setup();
    render(<SizedForm size="lg" />);
    await user.click(screen.getByRole('button', { name: 'Save search' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save search' });

    expect(dialog.querySelector('[data-slot="dialog-header"]')).toHaveClass('px-10', 'sm:pe-10');
    expect(dialog.querySelector('[data-slot="dialog-body"]')).toHaveClass(
      'min-h-0',
      'flex-1',
      'overflow-y-auto',
    );
  });

  it('Given a dialog without a size, When it opens, Then it keeps its original layout and shows no close button', async () => {
    const user = userEvent.setup();
    render(<SizedForm />);
    await user.click(screen.getByRole('button', { name: 'Save search' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save search' });

    expect(within(dialog).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    expect(dialog).not.toHaveAttribute('data-size');
    expect(dialog.querySelector('[data-glass-tier="thick"]')).toHaveClass('max-w-lg', 'max-h-dvh');
  });

  it('Given an open sized dialog with a nested Select, When Escape is pressed twice, Then the Select closes first and focus walks back to the trigger', async () => {
    const user = userEvent.setup();
    render(
      <SizedForm size="lg">
        <Select defaultValue="a">
          <SelectTrigger aria-label="Sort">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="a">Newest</SelectItem>
            <SelectItem value="b">Oldest</SelectItem>
          </SelectContent>
        </Select>
      </SizedForm>,
    );
    const trigger = screen.getByRole('button', { name: 'Save search' });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Save search' });
    const sort = within(dialog).getByRole('combobox', { name: 'Sort' });
    await user.click(sort);
    await screen.findByRole('listbox');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: 'Save search' })).toBeInTheDocument();
    await waitFor(() => expect(sort).toHaveFocus());

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});

describe('ResponsiveDialog (presentation="auto", proposal N15)', () => {
  it('Given a phone and size md, When it opens, Then it presents as a bottom drawer with a hidden drag handle and the close button', async () => {
    stubPhone();
    const user = userEvent.setup();
    render(<SizedForm size="md" presentation="auto" />);
    await user.click(screen.getByRole('button', { name: 'Save search' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save search' });

    expect(dialog).toHaveAttribute('data-dialog-presentation', 'drawer');
    const panel = dialog.querySelector('[data-drawer-panel]');
    expect(panel).toHaveClass('rounded-t-glass');
    expect(dialog.querySelector('[data-drawer-handle]')).toHaveAttribute('aria-hidden', 'true');
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('Given a phone and size sm, When it opens, Then it stays a centred dialog', async () => {
    stubPhone();
    const user = userEvent.setup();
    render(<SizedForm size="sm" presentation="auto" />);
    await user.click(screen.getByRole('button', { name: 'Save search' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save search' });

    expect(dialog).not.toHaveAttribute('data-dialog-presentation');
    expect(dialog.querySelector('[data-drawer-handle]')).toBeNull();
  });

  it('Given a wide screen, When an auto lg dialog opens, Then it is a centred dialog', async () => {
    const user = userEvent.setup();
    render(<SizedForm size="lg" presentation="auto" />);
    await user.click(screen.getByRole('button', { name: 'Save search' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save search' });

    expect(dialog).not.toHaveAttribute('data-dialog-presentation');
  });

  it('Given a phone drawer with a nested Select, When Escape is pressed twice, Then the Select closes first and focus returns to the trigger', async () => {
    stubPhone();
    const user = userEvent.setup();
    render(
      <SizedForm size="lg" presentation="auto">
        <Select defaultValue="a">
          <SelectTrigger aria-label="Sort">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="a">Newest</SelectItem>
            <SelectItem value="b">Oldest</SelectItem>
          </SelectContent>
        </Select>
      </SizedForm>,
    );
    const trigger = screen.getByRole('button', { name: 'Save search' });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Save search' });
    expect(dialog).toHaveAttribute('data-dialog-presentation', 'drawer');
    await user.click(within(dialog).getByRole('combobox', { name: 'Sort' }));
    await screen.findByRole('listbox');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: 'Save search' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('Given an uncontrolled phone drawer, When the scrim is pressed, Then it dismisses like a dialog', async () => {
    stubPhone();
    const user = userEvent.setup();
    render(<SizedForm size="md" presentation="auto" />);
    const trigger = screen.getByRole('button', { name: 'Save search' });
    await user.click(trigger);
    await screen.findByRole('dialog', { name: 'Save search' });

    await user.click(scrim());

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('Given a phone drawer with a running entry animation, Then drag attaches only after the animation finishes (#791)', async () => {
    stubPhone();
    let finishEntry!: () => void;
    const entryFinished = new Promise<void>((resolve) => {
      finishEntry = resolve;
    });
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement) {
        return this.getAttribute('role') === 'dialog' ? [{ finished: entryFinished }] : [];
      },
    });
    const user = userEvent.setup();
    render(<SizedForm size="md" presentation="auto" />);
    await user.click(screen.getByRole('button', { name: 'Save search' }));
    await screen.findByRole('dialog', { name: 'Save search' });

    // Flush microtasks: drag must stay unattached while the entry slide is still running.
    await Promise.resolve();
    expect(dragSpies.createDrawerDrag).not.toHaveBeenCalled();

    finishEntry();
    await waitFor(() => expect(dragSpies.createDrawerDrag).toHaveBeenCalledTimes(1));
  });

  it('Given a phone drawer dismissed before its entry animation finishes, Then drag never attaches (#791)', async () => {
    stubPhone();
    let finishEntry!: () => void;
    const entryFinished = new Promise<void>((resolve) => {
      finishEntry = resolve;
    });
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement) {
        return this.getAttribute('role') === 'dialog' && this.hasAttribute('data-open')
          ? [{ finished: entryFinished }]
          : [];
      },
    });
    const user = userEvent.setup();
    render(<SizedForm size="md" presentation="auto" />);
    await user.click(screen.getByRole('button', { name: 'Save search' }));
    await screen.findByRole('dialog', { name: 'Save search' });

    await user.click(scrim());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    finishEntry();
    await Promise.resolve();
    await Promise.resolve();
    expect(dragSpies.createDrawerDrag).not.toHaveBeenCalled();
  });
});
