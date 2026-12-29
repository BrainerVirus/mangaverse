import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Input } from '../components/ui/input.js';
import { Label } from '../components/ui/label.js';

/**
 * The field's contract in tokens: the theme's control edge (a 3:1 boundary, DESIGN.md §2.6) on
 * the surface, the 40px control height, the control radius and the shared focus ring.
 */
const FIELD_TOKENS = [
  'edge',
  'bg-surface',
  'h-10',
  // #946: 16px on mobile/coarse pointers so iOS Safari never auto-zooms on focus; 14px on md fine pointers.
  'text-base',
  'md:pointer-fine:text-sm',
  // DESIGN.md §7.4 (O1a): 40px on a fine pointer, at least 44px on a coarse one.
  'pointer-coarse:min-h-11',
  'rounded-control',
  'placeholder:text-muted-foreground',
  'focus-visible:outline-none',
  'focus-visible:ring-2',
  'focus-visible:ring-ring',
  'focus-visible:ring-offset-2',
  'disabled:cursor-not-allowed',
  'disabled:opacity-50',
] as const;

type ChangeSeen = { value: string; type: string; target: EventTarget; nativeType: string };

/** A controlled consumer that upper-cases what is typed, through the native onChange. */
function ShoutingField({ onSeen }: { onSeen: (seen: ChangeSeen) => void }) {
  const [value, setValue] = React.useReducer((_: string, next: string) => next, 'ab');
  return (
    <>
      <Label htmlFor="shout">Shout</Label>
      <Input
        id="shout"
        value={value}
        onChange={(event) => {
          onSeen({
            value: event.target.value,
            type: event.type,
            target: event.target,
            nativeType: event.nativeEvent.type,
          });
          setValue(event.target.value.toUpperCase());
        }}
      />
    </>
  );
}

describe('Input', () => {
  it('is a native textbox named by its label, with the same classes and placeholder', () => {
    render(
      <>
        <Label htmlFor="search">Search titles</Label>
        <Input id="search" placeholder="One Piece" className="max-w-sm" />
      </>,
    );

    const input = screen.getByRole('textbox', { name: 'Search titles' });
    expect(input.tagName).toBe('INPUT');
    expect(input).toHaveAttribute('placeholder', 'One Piece');
    expect(input).toHaveClass(...FIELD_TOKENS, 'max-w-sm');
    // The quiet hairline is not a field boundary; the consumer's class composes last.
    expect(input).not.toHaveClass('border-border');
    expect(input.className.endsWith(' max-w-sm')).toBe(true);
  });

  it('swaps the control radius for the pill shape and keeps the focus contract', () => {
    render(
      <>
        <Input aria-label="Default field" />
        <Input aria-label="Pill field" shape="pill" />
      </>,
    );

    expect(screen.getByRole('textbox', { name: 'Default field' })).toHaveClass(...FIELD_TOKENS);

    const pill = screen.getByRole('textbox', { name: 'Pill field' });
    expect(pill).toHaveClass('rounded-badge');
    expect(pill).not.toHaveClass('rounded-control');
    expect(pill).toHaveClass(
      'focus-visible:outline-none',
      'focus-visible:ring-2',
      'focus-visible:ring-ring',
      'focus-visible:ring-offset-2',
    );
  });

  it('hands a native onChange the React change event of the input element, keystroke by keystroke', async () => {
    const user = userEvent.setup();
    const seen: ChangeSeen[] = [];
    render(<ShoutingField onSeen={(change) => seen.push(change)} />);
    const input = screen.getByRole('textbox', { name: 'Shout' });

    await user.type(input, 'cd');

    expect(seen.map((change) => change.value)).toEqual(['abc', 'ABCd']);
    expect(seen.every((change) => change.type === 'change')).toBe(true);
    expect(seen.every((change) => change.nativeType === 'input')).toBe(true);
    expect(seen.every((change) => change.target === input)).toBe(true);
    expect(input).toHaveValue('ABCD');
  });

  it('keeps a controlled value when the consumer does not take the change', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(event: React.ChangeEvent<HTMLInputElement>) => void>();
    const { rerender } = render(<Input aria-label="Locked" value="fixed" onChange={onChange} />);
    const input = screen.getByRole('textbox', { name: 'Locked' });

    await user.type(input, 'x');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue('fixed');

    rerender(<Input aria-label="Locked" value="moved" onChange={onChange} />);
    expect(input).toHaveValue('moved');
  });

  it('writes a numeric value the way React writes it to a native input', () => {
    render(<Input aria-label="Cache limit" type="number" value={512} onChange={() => {}} />);

    expect(screen.getByRole('spinbutton', { name: 'Cache limit' })).toHaveValue(512);
  });

  it('keeps an uncontrolled default and lets typing change it', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(event: React.ChangeEvent<HTMLInputElement>) => void>();
    render(<Input aria-label="Name" defaultValue="Ka" onChange={onChange} />);
    const input = screen.getByRole('textbox', { name: 'Name' });
    expect(input).toHaveValue('Ka');

    await user.type(input, 'i');

    expect(input).toHaveValue('Kai');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0].target.value).toBe('Kai');
  });

  it('takes no typing and reports no change while disabled', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(event: React.ChangeEvent<HTMLInputElement>) => void>();
    render(<Input aria-label="Disabled" defaultValue="keep" disabled onChange={onChange} />);
    const input = screen.getByRole('textbox', { name: 'Disabled' });

    await user.type(input, 'x');

    expect(input).toBeDisabled();
    expect(input).toHaveValue('keep');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('forwards its ref to the input element and focuses through it', () => {
    const ref = React.createRef<HTMLInputElement>();
    render(<Input aria-label="Focus me" ref={ref} />);
    const input = screen.getByRole('textbox', { name: 'Focus me' });

    expect(ref.current).toBe(input);
    ref.current?.focus();
    expect(input).toHaveFocus();
  });

  it('submits its name and typed value with the form, and a reset brings the default back', async () => {
    const user = userEvent.setup();
    const submitted: string[] = [];
    render(
      <form
        aria-label="Profile"
        onSubmit={(event) => {
          event.preventDefault();
          submitted.push(String(new FormData(event.currentTarget).get('nickname')));
        }}
      >
        <Label htmlFor="nickname">Nickname</Label>
        <Input id="nickname" name="nickname" defaultValue="Ra" />
        <button type="submit">Save</button>
        <button type="reset">Reset</button>
      </form>,
    );
    const input = screen.getByRole('textbox', { name: 'Nickname' });

    await user.type(input, 'n{Enter}');
    expect(submitted).toEqual(['Ran']);

    await user.click(screen.getByRole('button', { name: 'Reset' }));
    await vi.waitFor(() => expect(input).toHaveValue('Ra'));
  });

  it('still forwards a native onSelect', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn<() => void>();
    render(<Input aria-label="Selectable" defaultValue="text" onSelect={onSelect} />);

    await user.tripleClick(screen.getByRole('textbox', { name: 'Selectable' }));

    expect(onSelect).toHaveBeenCalled();
  });

  it('holds back an IME-confirming Enter and forwards Enter once composition ends', () => {
    const onKeyDown = vi.fn<(key: string) => void>();
    render(<Input aria-label="Draft" onKeyDown={(event) => onKeyDown(event.key)} />);
    const input = screen.getByRole('textbox', { name: 'Draft' });

    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(onKeyDown).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onKeyDown).toHaveBeenCalledExactlyOnceWith('Enter');
  });
});

describe('Label', () => {
  // Decision: the experimental UI SDK Label is not adopted. It renders the same
  // <label> and the same focus/activation for every control we label, but it
  // adds an auto `id` and `data-slot`, observes the whole document for each
  // `htmlFor` label and blocks text selection on double-click, for no gain:
  // every MangaVerse label points at a natively labelable control.
  it('stays a plain native label with its classes and no SDK attributes', () => {
    render(
      <Label htmlFor="plain" className="text-sm">
        Plain
      </Label>,
    );

    const label = screen.getByText('Plain');
    expect(label.tagName).toBe('LABEL');
    expect(label).toHaveAttribute('for', 'plain');
    expect(label.className).toBe(
      'type-label peer-disabled:cursor-not-allowed peer-disabled:opacity-70 text-sm',
    );
    expect(label).not.toHaveAttribute('id');
    expect(label).not.toHaveAttribute('data-slot');
  });

  it('focuses its input on a click, by htmlFor or by wrapping it', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Label htmlFor="pointed">Pointed</Label>
        <Input id="pointed" />
        <Label>
          Wrapped
          <Input />
        </Label>
      </>,
    );

    await user.click(screen.getByText('Pointed'));
    expect(screen.getByRole('textbox', { name: 'Pointed' })).toHaveFocus();

    await user.click(screen.getByText('Wrapped'));
    expect(screen.getByRole('textbox', { name: 'Wrapped' })).toHaveFocus();
  });
});
