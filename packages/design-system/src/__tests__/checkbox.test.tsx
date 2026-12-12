import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Checkbox, CheckboxGroup, type CheckedState } from '../components/ui/checkbox.js';

// jsdom has no Web Animations API. The shared setup answers `getAnimations()` only for the
// UI SDK hosts it knows; the checkbox indicator also calls it as it animates out, so this file
// adds that host (no running animations: it unmounts at once) and defers to setup otherwise.
const inherited = Object.getOwnPropertyDescriptor(Element.prototype, 'getAnimations');
Object.defineProperty(Element.prototype, 'getAnimations', {
  configurable: true,
  get(this: Element) {
    if (this.closest('[data-slot="checkbox-indicator"]') !== null) return () => [];
    return inherited?.get?.call(this) ?? inherited?.value;
  },
});

/** A consumer that owns the three-state value, the way a select-all row does. */
function OwnedCheckbox({
  initial,
  onChange,
}: {
  initial: CheckedState;
  onChange: (next: CheckedState) => void;
}) {
  const [checked, setChecked] = React.useReducer(
    (_: CheckedState, next: CheckedState) => next,
    initial,
  );
  const id = React.useId();
  return (
    <>
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(next) => {
          setChecked(next);
          onChange(next);
        }}
      />
      <label htmlFor={id}>Select all</label>
    </>
  );
}

describe('Checkbox', () => {
  it('reflects unchecked, checked and indeterminate from one CheckedState value', () => {
    const { rerender } = render(<Checkbox aria-label="Chapter 1" checked={false} />);
    const box = screen.getByRole('checkbox', { name: 'Chapter 1' });
    expect(box).toHaveAttribute('aria-checked', 'false');
    expect(box).toHaveAttribute('data-unchecked');
    expect(box.querySelector('[data-slot="checkbox-indicator"]')).toBeNull();

    rerender(<Checkbox aria-label="Chapter 1" checked />);
    expect(box).toHaveAttribute('aria-checked', 'true');
    expect(box).toHaveAttribute('data-checked');
    expect(box.querySelector('[data-slot="checkbox-indicator"] svg')).toHaveClass('lucide-check');

    rerender(<Checkbox aria-label="Chapter 1" checked="indeterminate" />);
    expect(box).toHaveAttribute('aria-checked', 'mixed');
    expect(box).toHaveAttribute('data-indeterminate');
    expect(box.querySelector('[data-slot="checkbox-indicator"] svg')).toHaveClass('lucide-minus');
  });

  it('checks a mixed checkbox on press, then unchecks it', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(next: CheckedState) => void>();
    render(<OwnedCheckbox initial="indeterminate" onChange={onChange} />);
    const box = screen.getByRole('checkbox', { name: 'Select all' });

    await user.click(box);
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(box).toHaveAttribute('aria-checked', 'true');

    await user.click(screen.getByText('Select all'));
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(box).toHaveAttribute('aria-checked', 'false');
  });

  it('toggles with Space and keeps focus; Enter never toggles', async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn<(next: CheckedState) => void>();
    render(<Checkbox aria-label="Mark read" onCheckedChange={onCheckedChange} />);
    const box = screen.getByRole('checkbox', { name: 'Mark read' });

    await user.tab();
    expect(box).toHaveFocus();
    await user.keyboard(' ');
    expect(box).toHaveAttribute('aria-checked', 'true');
    expect(onCheckedChange).toHaveBeenCalledTimes(1);
    expect(onCheckedChange.mock.calls[0]?.[0]).toBe(true);

    await user.keyboard('{Enter}');
    expect(box).toHaveAttribute('aria-checked', 'true');
    expect(onCheckedChange).toHaveBeenCalledTimes(1);
    expect(box).toHaveFocus();
  });

  it('submits its name and value only while checked, and required blocks an unchecked form', () => {
    const { container } = render(
      <form>
        <Checkbox aria-label="Agree" name="terms" value="yes" required />
        <Checkbox aria-label="Newsletter" name="news" value="weekly" defaultChecked />
        <Checkbox aria-label="Mixed" name="mixed" defaultChecked="indeterminate" />
      </form>,
    );
    const form = container.querySelector('form');
    if (form === null) throw new Error('form missing');

    expect([...new FormData(form)]).toEqual([['news', 'weekly']]);
    expect(form.checkValidity()).toBe(false);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Agree' }));
    expect([...new FormData(form)]).toEqual([
      ['terms', 'yes'],
      ['news', 'weekly'],
    ]);
    expect(form.checkValidity()).toBe(true);
  });

  it('ignores presses while disabled or read-only', () => {
    const onCheckedChange = vi.fn<(next: CheckedState) => void>();
    render(
      <>
        <Checkbox aria-label="Locked" disabled onCheckedChange={onCheckedChange} />
        <Checkbox aria-label="Managed" readOnly defaultChecked onCheckedChange={onCheckedChange} />
      </>,
    );
    const locked = screen.getByRole('checkbox', { name: 'Locked' });
    const managed = screen.getByRole('checkbox', { name: 'Managed' });

    fireEvent.click(locked);
    fireEvent.click(managed);
    expect(onCheckedChange).not.toHaveBeenCalled();
    expect(locked).toHaveAttribute('data-disabled');
    expect(managed).toHaveAttribute('data-readonly');
    expect(managed).toHaveAttribute('aria-checked', 'true');
  });

  it('animates the indicator from data-starting-style and keeps a coarse-pointer target', () => {
    render(<Checkbox aria-label="Downloaded" defaultChecked />);
    const box = screen.getByRole('checkbox', { name: 'Downloaded' });
    const indicator = box.querySelector('[data-slot="checkbox-indicator"]');

    expect(indicator).toHaveClass(
      'data-starting-style:scale-0',
      'data-ending-style:scale-0',
      'motion-reduce:transition-none',
    );
    // The drawn 20px box gets its 44px touch target from the `after` layer (20 + 2 * 12).
    expect(box).toHaveClass('size-5', 'after:-inset-3', 'pointer-coarse:min-h-0');
    // Theme tokens, not a fixed accent: the fill and the glyph follow the palette.
    expect(box).toHaveClass('data-checked:bg-primary', 'text-primary-foreground');
  });
});

describe('CheckboxGroup', () => {
  it('derives an indeterminate parent from its children and selects all from it', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string[]) => void>();
    render(
      <CheckboxGroup
        aria-label="Chapters"
        defaultValue={['c1']}
        allValues={['c1', 'c2']}
        onValueChange={onValueChange}
      >
        <Checkbox parent aria-label="Select all" />
        <Checkbox value="c1" aria-label="Chapter 1" />
        <Checkbox value="c2" aria-label="Chapter 2" />
      </CheckboxGroup>,
    );
    const parent = screen.getByRole('checkbox', { name: 'Select all' });
    expect(parent).toHaveAttribute('aria-checked', 'mixed');

    await user.click(parent);
    expect(parent).toHaveAttribute('aria-checked', 'true');
    expect(onValueChange.mock.calls.at(-1)?.[0]).toEqual(['c1', 'c2']);
    expect(screen.getByRole('checkbox', { name: 'Chapter 2' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });
});
