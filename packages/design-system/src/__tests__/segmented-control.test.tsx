import * as React from 'react';
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SegmentedControl } from '../components/segmented-control.js';

const options = [
  { value: 'grid', label: 'Grid' },
  { value: 'list', label: 'List' },
  { value: 'compact', label: 'Compact' },
] as const;

type Layout = (typeof options)[number]['value'];

/** A consumer that keeps the value in its own state, the way LibraryToolbar does. */
function Harness({
  initial = 'grid',
  onChange,
  disabled,
  readOnly,
}: {
  initial?: Layout;
  onChange?: (value: Layout) => void;
  disabled?: boolean;
  readOnly?: boolean;
}) {
  const [value, setValue] = React.useReducer((_: Layout, next: Layout) => next, initial);
  return (
    <SegmentedControl
      label="Library layout"
      value={value}
      options={options}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
      {...(disabled === undefined ? {} : { disabled })}
      {...(readOnly === undefined ? {} : { readOnly })}
    />
  );
}

const radio = (name: string) => screen.getByRole('radio', { name });

describe('SegmentedControl', () => {
  afterEach(() => {
    cleanup();
  });

  it('checks the active option inside a labelled radio group', () => {
    render(
      <SegmentedControl
        label="Library layout"
        value="list"
        options={options}
        onChange={vi.fn<(value: string) => void>()}
      />,
    );

    const group = screen.getByRole('radiogroup', { name: 'Library layout' });
    expect(group).toBeVisible();
    expect(group).toHaveClass('rounded-badge');
    expect(group).toHaveAttribute('data-orientation', 'horizontal');
    expect(radio('List')).toHaveAttribute('aria-checked', 'true');
    expect(radio('List')).toHaveAttribute('data-checked');
    expect(radio('Grid')).toHaveAttribute('aria-checked', 'false');
    expect(radio('Grid')).toHaveAttribute('data-unchecked');
    // No pressed-button group remains.
    expect(screen.queryByRole('button', { pressed: true })).toBeNull();

    // The checked option reads foreground over the raised pill; coral stays for primary actions.
    expect(radio('List')).toHaveClass('data-[checked]:text-foreground');
    expect(radio('List')).not.toHaveClass('bg-primary');
    expect(radio('List')).toHaveClass('pointer-coarse:min-h-11');
  });

  it('renders an icon in place of the label and keeps the label as the name', () => {
    render(
      <SegmentedControl
        label="Library layout"
        value="grid"
        options={[
          { value: 'grid', label: 'Grid', icon: <svg data-testid="grid-icon" aria-hidden /> },
          { value: 'list', label: 'List' },
        ]}
        onChange={vi.fn<(value: string) => void>()}
      />,
    );

    expect(radio('Grid')).toContainElement(screen.getByTestId('grid-icon'));
    expect(radio('Grid')).not.toHaveTextContent('Grid');
  });

  it('selects an option through onChange', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: string) => void>();
    render(
      <SegmentedControl
        label="Library layout"
        value="list"
        options={options}
        onChange={onChange}
      />,
    );

    await user.click(radio('Compact'));
    expect(onChange).toHaveBeenCalledWith('compact');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('Given focus, Then the group is one tab stop and arrow keys move and check, wrapping at the ends', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: Layout) => void>();
    render(
      <>
        <button type="button">Before</button>
        <Harness initial="list" onChange={onChange} />
        <button type="button">After</button>
      </>,
    );

    await user.tab();
    await user.tab();
    expect(radio('List')).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(radio('List')).toHaveFocus();

    await user.keyboard('{ArrowRight}');
    expect(radio('Compact')).toHaveFocus();
    expect(radio('Compact')).toHaveAttribute('aria-checked', 'true');
    expect(onChange).toHaveBeenLastCalledWith('compact');

    await user.keyboard('{ArrowRight}');
    expect(radio('Grid')).toHaveFocus();
    expect(onChange).toHaveBeenLastCalledWith('grid');

    await user.keyboard('{ArrowUp}');
    expect(radio('Compact')).toHaveFocus();
    expect(radio('Compact')).toHaveAttribute('aria-checked', 'true');
  });

  it('disables every option together: nothing focuses or changes', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: Layout) => void>();
    render(
      <>
        <Harness initial="grid" onChange={onChange} disabled />
        <button type="button">After</button>
      </>,
    );

    expect(screen.getByRole('radiogroup')).toHaveAttribute('data-disabled');
    for (const option of options) {
      expect(radio(option.label)).toHaveAttribute('data-disabled');
    }
    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    await user.click(radio('List'));
    expect(onChange).not.toHaveBeenCalled();
    expect(radio('Grid')).toHaveAttribute('aria-checked', 'true');
  });

  it('Given readOnly, Then arrows move focus without checking and clicks change nothing', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: Layout) => void>();
    render(<Harness initial="grid" onChange={onChange} readOnly />);

    expect(screen.getByRole('radiogroup')).toHaveAttribute('data-readonly');
    await user.tab();
    expect(radio('Grid')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(radio('List')).toHaveFocus();
    expect(radio('List')).toHaveAttribute('aria-checked', 'false');
    await user.click(radio('Compact'));
    expect(onChange).not.toHaveBeenCalled();
    expect(radio('Grid')).toHaveAttribute('aria-checked', 'true');
  });

  it('Given a count, Then it follows the label and is part of the name', () => {
    render(
      <SegmentedControl
        label="Filter"
        value="all"
        options={[
          { value: 'all', label: 'All' },
          { value: 'unread', label: 'Unread', count: 12 },
        ]}
        onChange={() => {}}
      />,
    );
    expect(radio('Unread 12')).toHaveTextContent('Unread12');
    expect(radio('All')).toHaveTextContent(/^All$/);
  });

  it('Given scroll, Then options keep their label width inside a scroller with the shared fade', () => {
    render(
      <SegmentedControl
        label="Filter"
        value="grid"
        options={options}
        onChange={() => {}}
        size="sm"
        scroll
      />,
    );
    const group = screen.getByRole('radiogroup', { name: 'Filter' });
    const frame = group.closest('[data-slot="segmented-control-scroll"]');
    // Nothing is cut off in jsdom, so both ends report reached and no fade shows.
    expect(frame).toHaveAttribute('data-at-x-start');
    expect(frame).toHaveAttribute('data-at-x-end');
    expect(group.parentElement).toHaveClass('overflow-x-auto');
    expect(radio('Compact')).toHaveClass('min-w-max');
    expect(radio('Compact')).not.toHaveClass('min-w-0');
  });

  it('stacks vertically when asked', () => {
    render(
      <SegmentedControl
        label="Library layout"
        value="grid"
        options={options}
        orientation="vertical"
        onChange={vi.fn<(value: string) => void>()}
      />,
    );

    const group = screen.getByRole('radiogroup');
    expect(group).toHaveAttribute('data-orientation', 'vertical');
    expect(group).toHaveClass('data-[orientation=vertical]:flex-col');
  });
});

describe('SegmentedControl indicator', () => {
  // jsdom has no layout. Give each option the box a browser would lay out in a row, so
  // the indicator's measurement is real.
  const boxes: Record<string, { left: number; width: number }> = {
    Grid: { left: 2, width: 40 },
    List: { left: 44, width: 36 },
    Compact: { left: 82, width: 72 },
  };
  const boxOf = (el: HTMLElement) =>
    boxes[el.getAttribute('aria-label') ?? ''] ?? { left: 0, width: 156 };

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return boxOf(this).left;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(2);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return boxOf(this).width;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(36);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const { left, width } = boxOf(this);
      return DOMRect.fromRect({ x: left, y: 2, width, height: 36 });
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  const indicator = () => {
    const el = screen
      .getByRole('radiogroup')
      .querySelector<HTMLElement>('[data-slot="segmented-control-indicator"]');
    if (el === null) throw new Error('no indicator');
    return el;
  };

  it('Given a checked option, Then one hidden raised pill sits on it and slides only after the first change', async () => {
    const user = userEvent.setup();
    render(<Harness initial="grid" />);

    const pill = indicator();
    expect(pill).toHaveAttribute('aria-hidden', 'true');
    expect(pill).toHaveClass(
      'bg-surface-raised',
      'shadow-sm',
      'not-data-[visible]:invisible',
      'data-[activation-direction=none]:transition-none',
      'motion-reduce:transition-none',
    );
    await waitFor(() => expect(pill).toHaveAttribute('data-visible'));
    const varOf = (name: string) =>
      Number.parseFloat(pill.style.getPropertyValue(`--segmented-control-indicator-${name}`));
    expect(varOf('width')).toBe(40);
    expect(pill).toHaveAttribute('data-activation-direction', 'none');

    await user.click(radio('Compact'));
    await waitFor(() => expect(varOf('width')).toBe(72));
    expect(pill).toHaveAttribute('data-activation-direction', 'right');

    await act(async () => {
      await user.click(radio('List'));
    });
    await waitFor(() => expect(varOf('width')).toBe(36));
    expect(pill).toHaveAttribute('data-activation-direction', 'left');
  });
  it('Given size sm, Then the trough is the 36px toolbar control and each option stays a 44px coarse pointer target', () => {
    render(
      <SegmentedControl
        label="Filter"
        value="grid"
        options={options}
        onChange={() => {}}
        size="sm"
      />,
    );
    const group = screen.getByRole('radiogroup', { name: 'Filter' });
    expect(group).toHaveClass('pointer-coarse:p-0');
    expect(radio('Grid')).toHaveClass('h-8', 'pointer-coarse:min-h-11');
  });

  it('Given the default size, Then options keep the 36px height', () => {
    render(<Harness />);
    expect(radio('Grid')).toHaveClass('h-9');
  });
});
