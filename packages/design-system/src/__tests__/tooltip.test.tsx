import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';
import { Tooltip } from '../components/ui/tooltip.js';
import { Button } from '../components/ui/button.js';

function tooltipFor(trigger: HTMLElement): HTMLElement {
  const tooltip = document.querySelector<HTMLElement>('[role="tooltip"]');
  if (tooltip === null) throw new Error('no tooltip in the page');
  // A tooltip without an id cannot be linked; the old CSS-only bubble had none,
  // and treating the missing id as a match hid that.
  expect(tooltip.id).not.toBe('');
  const ids = [trigger.getAttribute('aria-describedby'), trigger.getAttribute('aria-labelledby')]
    .join(' ')
    .split(/\s+/);
  expect(ids).toContain(tooltip.id);
  return tooltip;
}

function isOpen(tooltip: HTMLElement): boolean {
  return tooltip.hasAttribute('data-open');
}

describe('Tooltip', () => {
  it('Given a placement and the reader tone, When hovered, Then the bubble opens on that side in stage glass', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip content="Next page" side="top" tone="reader">
        <Button aria-label="Next page">n</Button>
      </Tooltip>,
    );
    const button = screen.getByRole('button', { name: 'Next page' });
    await user.hover(button);
    const bubble = tooltipFor(button);
    await waitFor(() => expect(isOpen(bubble)).toBe(true));
    expect(bubble).toHaveAttribute('data-side', 'top');
    expect(bubble).toHaveClass('glass-stage', 'text-stage-foreground', 'pointer-coarse:hidden');
    expect(bubble).not.toHaveClass('bg-popover');
    // §7.6: a 1px stage hairline and one fixed shadow, never the theme's edge or elevation.
    expect(bubble).toHaveClass('stage-popup');
    expect(bubble).not.toHaveClass('edge', 'shadow-md');
  });

  it('keeps the child button as the trigger, with its own name, and never nests a control', () => {
    render(
      <Tooltip content="Toggle Sidebar">
        <Button aria-label="Collapse sidebar">x</Button>
      </Tooltip>,
    );
    const button = screen.getByRole('button', { name: 'Collapse sidebar' });
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(button.querySelector('button, a')).toBeNull();
    expect(button.closest('button')).toBe(button);
    expect(button.parentElement?.closest('button, a')).toBeNull();
    // Named by its aria-label; the tooltip describes it.
    expect(button).toHaveAccessibleName('Collapse sidebar');
    expect(button).toHaveAccessibleDescription('Toggle Sidebar');
    expect(tooltipFor(button)).toHaveTextContent('Toggle Sidebar');
  });

  it('keeps a rail link a link, with the same name and no repeated description', () => {
    render(
      <Tooltip content="Library">
        <a href="/library" aria-label="Library">
          <svg aria-hidden="true" />
        </a>
      </Tooltip>,
    );
    const link = screen.getByRole('link', { name: 'Library' });
    expect(link).toHaveAttribute('href', '/library');
    expect(link).not.toHaveAttribute('type');
    expect(link.querySelector('button, a')).toBeNull();
    expect(link).toHaveAccessibleName('Library');
    expect(link).not.toHaveAccessibleDescription('Library');
    expect(tooltipFor(link)).toHaveTextContent('Library');
  });

  it('keeps the child type and the child ref', () => {
    const childRef = React.createRef<HTMLButtonElement>();
    render(
      <form>
        <Tooltip content="Save">
          <Button ref={childRef} type="submit" aria-label="Save now">
            s
          </Button>
        </Tooltip>
      </form>,
    );
    const button = screen.getByRole('button', { name: 'Save now' });
    expect(button).toHaveAttribute('type', 'submit');
    expect(childRef.current).toBe(button);
  });

  it('is hidden and out of the reading order until the trigger is hovered', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip content="Toggle theme">
        <Button aria-label="Theme">t</Button>
      </Tooltip>,
    );
    const button = screen.getByRole('button', { name: 'Theme' });
    const tooltip = tooltipFor(button);
    expect(isOpen(tooltip)).toBe(false);
    expect(tooltip).not.toBeVisible();
    expect(screen.queryByRole('tooltip')).toBeNull();

    await user.hover(button);
    // No open delay: the rail expands on hover after 200 ms, so the SDK's 600 ms
    // default would make this fail (and the rail tooltip never show).
    await waitFor(() => expect(isOpen(tooltip)).toBe(true), { timeout: 150 });
    expect(screen.getByRole('tooltip')).toHaveTextContent('Toggle theme');

    // jsdom has no layout, so leave to a point away from the trigger-to-tooltip corridor.
    await user.pointer({ target: document.body, coords: { clientX: 600, clientY: 600 } });
    await waitFor(() => expect(isOpen(tooltip)).toBe(false));
  });

  it('opens on keyboard focus, closes on Escape with focus kept, and closes on blur', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Tooltip content="Command palette">
          <Button aria-label="Commands">k</Button>
        </Tooltip>
        <Button>after</Button>
      </>,
    );
    const button = screen.getByRole('button', { name: 'Commands' });
    const tooltip = tooltipFor(button);

    await user.tab();
    expect(button).toHaveFocus();
    await waitFor(() => expect(isOpen(tooltip)).toBe(true));

    await user.keyboard('{Escape}');
    await waitFor(() => expect(isOpen(tooltip)).toBe(false));
    expect(button).toHaveFocus();

    await user.tab({ shift: true });
    await user.tab();
    await waitFor(() => expect(isOpen(tooltip)).toBe(true));
    await user.tab();
    expect(screen.getByRole('button', { name: 'after' })).toHaveFocus();
    await waitFor(() => expect(isOpen(tooltip)).toBe(false));
  });

  it('does not steal the click from its trigger', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn<() => void>();
    render(
      <Tooltip content="Toggle Sidebar">
        <Button aria-label="Collapse sidebar" onClick={onClick}>
          x
        </Button>
      </Tooltip>,
    );
    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('shows nothing for a disabled trigger', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip content="Unavailable">
        <Button aria-label="Sync" disabled>
          s
        </Button>
      </Tooltip>,
    );
    const button = screen.getByRole('button', { name: 'Sync' });
    await user.hover(button);
    button.dispatchEvent(new FocusEvent('focus'));
    expect(screen.queryByRole('tooltip')).toBeNull();
    const tooltip = document.querySelector('[role="tooltip"]');
    expect(tooltip === null || !tooltip.hasAttribute('data-open')).toBe(true);
  });

  it('keeps the wrapper className and ref, and opens on the right edge with the bubble look', async () => {
    const user = userEvent.setup();
    const ref = React.createRef<HTMLSpanElement>();
    const { container } = render(
      <Tooltip ref={ref} content="Library" className="w-full">
        <Button aria-label="Library">l</Button>
      </Tooltip>,
    );
    const wrapper = container.firstElementChild;
    expect(wrapper).toBe(ref.current);
    expect(wrapper).toHaveClass('flex', 'w-full');

    const button = screen.getByRole('button', { name: 'Library' });
    const tooltip = tooltipFor(button);
    await user.hover(button);
    await waitFor(() => expect(isOpen(tooltip)).toBe(true));
    expect(tooltip).toHaveAttribute('data-side', 'right');
    expect(tooltip).toHaveClass(
      'whitespace-nowrap',
      'rounded-control',
      'bg-popover',
      'px-3',
      'py-1.5',
      'text-sm',
      'text-popover-foreground',
      'shadow-md',
    );
  });

  it('needs no animation to appear, and drops the fade for reduced motion', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip content="Library">
        <Button aria-label="Library">l</Button>
      </Tooltip>,
    );
    const button = screen.getByRole('button', { name: 'Library' });
    const tooltip = tooltipFor(button);
    expect(tooltip).toHaveClass('motion-reduce:transition-none');
    // jsdom runs no animations: the tooltip still opens and shows.
    await user.hover(button);
    await waitFor(() => expect(isOpen(tooltip)).toBe(true));
    expect(tooltip).toBeVisible();
  });
});
