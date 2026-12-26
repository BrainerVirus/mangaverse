import * as React from 'react';
import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button } from '../components/ui/button.js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '../components/ui/dialog.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select.js';

/** The page scroller jsdom reports, which the scroll lock writes to. */
const scroller = () => document.documentElement;

function TriggeredDialog({ children }: { children?: React.ReactNode }) {
  return (
    <>
      <button type="button">Page action</button>
      <Dialog>
        <DialogTrigger render={<Button variant="outline" />}>Open settings</DialogTrigger>
        <DialogContent>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>Change how the app behaves.</DialogDescription>
          <button type="button">Inside action</button>
          {children}
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * A dialog opened from inside another. The inner one renders beside the outer
 * in React: a thick GlassSurface refuses to nest inside another (DESIGN.md
 * §2.5), so the app never puts one DialogContent inside another's children.
 */
function NestedDialogs() {
  const [innerOpen, setInnerOpen] = useState(false);
  return (
    <>
      <Dialog>
        <DialogTrigger render={<Button />}>Open outer</DialogTrigger>
        <DialogContent data-testid="outer">
          <DialogTitle>Outer</DialogTitle>
          <Button onClick={() => setInnerOpen(true)}>Open inner</Button>
        </DialogContent>
      </Dialog>
      <Dialog open={innerOpen} onOpenChange={setInnerOpen}>
        <DialogContent data-testid="inner">
          <DialogTitle>Inner</DialogTitle>
          <button type="button">Inner action</button>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** jsdom does not reflect `inert` to an attribute, so read the property up the tree. */
function isInert(el: Element): boolean {
  for (let node: Element | null = el; node; node = node.parentElement) {
    if ((node as HTMLElement & { inert?: boolean }).inert === true) return true;
  }
  return false;
}

describe('Dialog behavior', () => {
  it('Given a trigger composed with Button, When it is pressed, Then the dialog opens with focus inside and Escape returns focus to it', async () => {
    const user = userEvent.setup();
    render(<TriggeredDialog />);
    const trigger = screen.getByRole('button', { name: 'Open settings' });
    expect(trigger).toHaveAttribute('data-slot', 'dialog-trigger');
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');

    await user.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('Given an open dialog, When the scrim is pressed, Then it closes and focus returns to the trigger', async () => {
    const user = userEvent.setup();
    render(<TriggeredDialog />);
    const trigger = screen.getByRole('button', { name: 'Open settings' });
    await user.click(trigger);
    await screen.findByRole('dialog');

    const scrim = document.querySelector<HTMLElement>('[data-slot="dialog-backdrop"]');
    expect(scrim).toHaveClass('glass-scrim');
    await user.click(scrim!);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('Given a controlled dialog, When the app closes it, Then focus returns to the element that opened it', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    function Controlled({ open }: { open: boolean }) {
      return (
        <>
          <button type="button" onClick={() => onOpenChange(true)}>
            Open by state
          </button>
          <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent>
              <DialogTitle>Controlled</DialogTitle>
              <button type="button">Confirm</button>
            </DialogContent>
          </Dialog>
        </>
      );
    }
    const { rerender } = render(<Controlled open={false} />);
    const opener = screen.getByRole('button', { name: 'Open by state' });
    await user.click(opener);
    rerender(<Controlled open />);
    const dialog = await screen.findByRole('dialog', { name: 'Controlled' });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    rerender(<Controlled open={false} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(opener).toHaveFocus());
    // A close the app made itself is not reported back as a request.
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it('Given a finalFocus ref, When the dialog closes, Then focus goes to that element', async () => {
    const user = userEvent.setup();
    function WithFinalFocus() {
      const target = React.useRef<HTMLButtonElement>(null);
      return (
        <>
          <button type="button" ref={target}>
            Return here
          </button>
          <Dialog>
            <DialogTrigger>Open</DialogTrigger>
            <DialogContent finalFocus={target}>
              <DialogTitle>Final focus</DialogTitle>
              <button type="button">Inside</button>
            </DialogContent>
          </Dialog>
        </>
      );
    }
    render(<WithFinalFocus />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Return here' })).toHaveFocus());
  });

  it('Given a nested dialog, When Escape is pressed, Then only the inner one closes, and the next Escape closes the outer', async () => {
    const user = userEvent.setup();
    render(<NestedDialogs />);
    const outerTrigger = screen.getByRole('button', { name: 'Open outer' });
    await user.click(outerTrigger);
    const outer = await screen.findByTestId('outer');
    const innerTrigger = within(outer).getByRole('button', { name: 'Open inner' });
    await user.click(innerTrigger);
    const inner = await screen.findByTestId('inner');
    await waitFor(() => expect(inner.contains(document.activeElement)).toBe(true));

    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('inner')).not.toBeInTheDocument();
    expect(screen.getByTestId('outer')).toBeInTheDocument();
    await waitFor(() => expect(innerTrigger).toHaveFocus());

    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('outer')).not.toBeInTheDocument();
    await waitFor(() => expect(outerTrigger).toHaveFocus());
  });

  it('Given a nested dialog, When it opens, Then its scrim and panel stack above the outer dialog', async () => {
    const user = userEvent.setup();
    render(<NestedDialogs />);
    await user.click(screen.getByRole('button', { name: 'Open outer' }));
    await user.click(await screen.findByRole('button', { name: 'Open inner' }));
    const outer = await screen.findByTestId('outer');
    const inner = await screen.findByTestId('inner');

    const scrims = Array.from(
      document.querySelectorAll<HTMLElement>('[data-slot="dialog-backdrop"]'),
    );
    expect(scrims).toHaveLength(2);
    const innerScrim = scrims.at(-1);
    // Every layer is `fixed z-50`, so document order decides what paints on top:
    // the inner scrim and panel both follow the outer panel. (Scrim before its own
    // panel holds in a browser, where the scrim renders in place; jsdom has no
    // top layer, so UI SDK portals it separately. The E2E pins that order.)
    const follows = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(outer, innerScrim!)).toBe(true);
    expect(follows(outer, inner)).toBe(true);
    for (const layer of [...scrims, outer.parentElement!, inner.parentElement!]) {
      expect(layer).toHaveClass('fixed', 'z-50');
    }
  });

  it('Given an open Select inside a dialog, When Escape is pressed, Then only the Select closes', async () => {
    const user = userEvent.setup();
    render(
      <TriggeredDialog>
        <Select defaultValue="a">
          <SelectTrigger aria-label="Letter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="a">Alpha</SelectItem>
            <SelectItem value="b">Bravo</SelectItem>
          </SelectContent>
        </Select>
      </TriggeredDialog>,
    );
    await user.click(screen.getByRole('button', { name: 'Open settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Letter' }));
    await screen.findByRole('listbox');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Given dialogs open, When they close in turn, Then the page stays locked and inert until the last one closes', async () => {
    const user = userEvent.setup();
    scroller().style.overflow = 'auto';
    render(
      <>
        <button type="button">Page action</button>
        <NestedDialogs />
      </>,
    );
    const page = screen.getByRole('button', { name: 'Page action' });

    await user.click(screen.getByRole('button', { name: 'Open outer' }));
    await waitFor(() => expect(scroller().style.overflow).toBe('hidden'));
    await waitFor(() => expect(isInert(page)).toBe(true));
    // The outer dialog's own panel stays usable.
    expect(isInert(screen.getByTestId('outer'))).toBe(false);

    await user.click(await screen.findByRole('button', { name: 'Open inner' }));
    await screen.findByTestId('inner');
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('inner')).not.toBeInTheDocument();
    // The outer dialog still holds the lock: closing the inner one restores nothing.
    expect(scroller().style.overflow).toBe('hidden');
    expect(isInert(page)).toBe(true);

    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('outer')).not.toBeInTheDocument();
    expect(scroller().style.overflow).toBe('auto');
    expect(isInert(page)).toBe(false);
    scroller().style.removeProperty('overflow');
  });

  it('Given a consumer role, When the dialog renders, Then it keeps the role with its name and modal state', async () => {
    render(
      <Dialog open>
        <DialogContent role="alertdialog">
          <DialogTitle>Delete theme?</DialogTitle>
          <DialogDescription>This cannot be undone.</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete theme?',
      description: 'This cannot be undone.',
    });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
  });

  it('Given the reader tone, When the dialog renders, Then the panel is stage glass with opacity-only presence and no theme texture', async () => {
    render(
      <Dialog open>
        <DialogContent tone="reader" data-testid="reader-panel">
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Press ? again to close.</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    const panel = await screen.findByTestId('reader-panel');
    const surface = panel.querySelector<HTMLElement>('[data-glass-tier]');
    expect(surface).not.toBeNull();
    expect(surface).toHaveAttribute('data-glass-tier', 'stage');
    expect(surface).toHaveAttribute('data-glass-tone', 'reader');
    // §7.6: reader dialogs use opacity only — no rise or scale travel.
    expect(surface!.className).not.toContain('zoom-in-97');
    expect(surface!.className).not.toContain('slide-in-from-bottom-2');
    expect(panel.querySelector('[data-overlay-texture]')).toBeNull();
    // §7.6: the stage hairline and fixed shadow, never the theme's edge or elevation.
    expect(surface).toHaveClass('stage-popup');
    expect(surface).not.toHaveClass('edge', 'shadow-xl');
    expect(screen.getByText('Press ? again to close.')).toHaveClass('text-stage-muted-foreground');
  });

  it('Given an open dialog, When it renders, Then it sits inline in a body portal, outside the top layer', async () => {
    render(
      <Dialog open>
        <DialogContent data-testid="panel">
          <DialogTitle>Inline</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const panel = await screen.findByTestId('panel');
    const positioner = panel.parentElement!;
    expect(positioner.parentElement).toBe(document.body);
    expect(positioner).toHaveClass('pointer-events-none', 'fixed', 'inset-0', 'z-50');
    expect(panel.tagName).toBe('DIV');
    expect(panel).not.toHaveAttribute('popover');
    expect(panel.closest('dialog')).toBeNull();
  });

  it.each([
    ['an element', (el: HTMLElement) => el],
    ['a ref', (el: HTMLElement) => ({ current: el })],
    ['a callback', (el: HTMLElement) => () => el],
  ])(
    'Given initialFocus as %s, When the dialog opens, Then focus goes to that element',
    async (_kind, toTarget) => {
      const user = userEvent.setup();
      function WithInitialFocus() {
        const [target, setTarget] = useState<HTMLButtonElement | null>(null);
        return (
          <Dialog>
            <DialogTrigger>Open</DialogTrigger>
            <DialogContent initialFocus={target ? toTarget(target) : undefined}>
              <DialogTitle>Initial focus</DialogTitle>
              <button type="button">First</button>
              <button type="button" ref={setTarget}>
                Second
              </button>
            </DialogContent>
          </Dialog>
        );
      }
      render(<WithInitialFocus />);
      await user.click(screen.getByRole('button', { name: 'Open' }));
      await screen.findByRole('dialog');
      // The target is not the first tabbable, so focus landing on it proves the
      // union member was resolved rather than the default pick.
      await waitFor(() => expect(screen.getByRole('button', { name: 'Second' })).toHaveFocus());
    },
  );

  it('Given a controlled dialog, When Escape closes it, Then onOpenChange gets only the next boolean', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>Narrowed</DialogTitle>
          <button type="button">Inside</button>
        </DialogContent>
      </Dialog>,
    );
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange.mock.calls[0]).toEqual([false]);
  });
});

describe('DialogContent without a surface', () => {
  it('floats its children with no panel and closes from the keyboard', async () => {
    const user = userEvent.setup();
    render(
      <Dialog>
        <DialogTrigger render={<Button />}>Look</DialogTrigger>
        <DialogContent surface="none">
          <DialogTitle>Kumo Scans</DialogTitle>
          <button type="button">Inside action</button>
        </DialogContent>
      </Dialog>,
    );
    await user.click(screen.getByRole('button', { name: 'Look' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kumo Scans' });
    expect(dialog.querySelector('[data-glass-tier]')).toBeNull();
    const close = within(dialog).getByRole('button', { name: 'Close' });
    // Out of sight until the focus reaches it.
    expect(close).toHaveClass('sr-only', 'focus-visible:not-sr-only');
    close.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
