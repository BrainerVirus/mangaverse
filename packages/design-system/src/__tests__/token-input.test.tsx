import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { TokenInput, type TokenInputProps } from '../components/ui/token-input.js';

type Harness = Partial<TokenInputProps> & { readonly initial?: readonly string[] };

const NO_TOKENS: readonly string[] = [];

/** Owns the committed list the way a settings field does, and reports each change. */
function Controlled({ initial = NO_TOKENS, onValueChange, ...props }: Harness) {
  const [tokens, setTokens] = React.useReducer(
    (_: readonly string[], next: readonly string[]) => next,
    initial,
  );
  return (
    <TokenInput
      aria-label="Tags"
      {...props}
      value={tokens}
      onValueChange={(next) => {
        setTokens(next);
        onValueChange?.(next);
      }}
    />
  );
}

function chips(): string[] {
  return [...document.querySelectorAll('[data-slot="token-input-token"]')].map(
    (chip) => chip.textContent,
  );
}

/** jsdom has no layout to resolve End in a contenteditable, so place the caret directly. */
function caretAtEnd(element: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  fireEvent(document, new Event('selectionchange'));
}

function editor(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Tags' });
}

/** The shared field surface (Input since #609): the theme edge on the surface fill, no shadow. */
const FIELD_TOKENS = [
  'edge',
  'bg-surface',
  'min-h-11',
  'text-base',
  'md:pointer-fine:text-sm',
  'rounded-control',
  'focus-visible:outline-none',
  'focus-visible:ring-2',
  'focus-visible:ring-ring',
  'focus-visible:ring-offset-2',
  'data-disabled:cursor-not-allowed',
  'data-disabled:opacity-50',
] as const;

describe('TokenInput', () => {
  it('wears the shared field surface, not the quiet hairline', () => {
    render(<Controlled placeholder="action, romance" />);

    expect(editor()).toHaveClass(...FIELD_TOKENS);
    expect(editor()).not.toHaveClass('border-border', 'bg-background', 'border-destructive');
    expect(editor().className).not.toMatch(/(^|\s)shadow-/);
    // The placeholder picture insets by the same edge width, so it sits on the caret's line.
    expect(screen.getByText('action, romance')).toHaveClass(
      'edge',
      'border-transparent',
      'text-base',
      'md:pointer-fine:text-sm',
    );
  });

  it('renders each committed value as a chip with its own remove control', () => {
    render(<Controlled initial={['action', 'drama']} />);

    expect(chips()).toEqual(['action', 'drama']);
    const removes = document.querySelectorAll('[data-slot="token-input-token-remove"]');
    expect(removes).toHaveLength(2);
    // 44px on touch screens.
    expect(removes[0]).toHaveClass('pointer-coarse:min-h-11', 'pointer-coarse:min-w-11');
    expect(editor()).toHaveClass('min-h-11');
  });

  it('commits the typed draft on Enter', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(next: readonly string[]) => void>();
    render(<Controlled onValueChange={onValueChange} />);

    await user.click(editor());
    await user.keyboard('romance{Enter}');

    expect(onValueChange).toHaveBeenLastCalledWith(['romance']);
    expect(chips()).toEqual(['romance']);
  });

  it('commits text before a typed comma and keeps the rest as the draft', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(next: readonly string[]) => void>();
    render(<Controlled onValueChange={onValueChange} />);

    await user.click(editor());
    await user.keyboard('en,ja');

    expect(onValueChange).toHaveBeenLastCalledWith(['en']);
    expect(chips()).toEqual(['en']);
    expect(editor()).toHaveTextContent('ja');
  });

  it('commits the draft when the field loses focus', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(next: readonly string[]) => void>();
    const onCommit = vi.fn<() => void>();
    render(
      <>
        <Controlled onValueChange={onValueChange} onCommit={onCommit} />
        <button type="button">Elsewhere</button>
      </>,
    );

    await user.click(editor());
    await user.keyboard('isekai');
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));

    expect(onValueChange).toHaveBeenLastCalledWith(['isekai']);
    expect(onCommit).toHaveBeenCalled();
  });

  it('splits a pasted list on commas and whitespace into several chips', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(next: readonly string[]) => void>();
    render(<Controlled initial={['en']} onValueChange={onValueChange} />);

    await user.click(editor());
    caretAtEnd(editor());
    await user.paste('ja, ko\nfr');

    expect(onValueChange).toHaveBeenLastCalledWith(['en', 'ja', 'ko', 'fr']);
    expect(chips()).toEqual(['en', 'ja', 'ko', 'fr']);
  });

  it('announces rejected fragments and keeps the valid ones', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(next: readonly string[]) => void>();
    const twoLetters = (fragment: string) => {
      const code = fragment.trim().toLowerCase();
      return /^[a-z]{2}$/.test(code) ? code : null;
    };
    render(<Controlled normalize={twoLetters} onValueChange={onValueChange} />);

    await user.click(editor());
    await user.paste('EN, english, ja');

    expect(onValueChange).toHaveBeenLastCalledWith(['en', 'ja']);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Not added: english');
    expect(editor()).toHaveAttribute('aria-invalid', 'true');
    expect(editor()).toHaveClass('edge', 'border-destructive');
    expect(editor().getAttribute('aria-describedby')).toContain(status.id);
  });

  it('removes the last chip with Backspace from an empty draft', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(next: readonly string[]) => void>();
    render(<Controlled initial={['action', 'drama']} onValueChange={onValueChange} />);

    await user.click(editor());
    caretAtEnd(editor());
    await user.keyboard('x{Backspace}');
    expect(onValueChange).not.toHaveBeenCalled();
    expect(chips()).toEqual(['action', 'drama']);

    await user.keyboard('{Backspace}');
    expect(onValueChange).toHaveBeenLastCalledWith(['action']);
    expect(chips()).toEqual(['action']);
  });

  it('keeps text typed before a chip where it was typed', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(next: readonly string[]) => void>();
    render(<Controlled initial={['drama']} onValueChange={onValueChange} />);

    // jsdom puts the caret at the start of the editor, before the chip.
    await user.click(editor());
    await user.keyboard('action,');

    expect(onValueChange).toHaveBeenLastCalledWith(['action', 'drama']);
    expect(chips()).toEqual(['action', 'drama']);
  });

  it('removes one chip with its remove control', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(next: readonly string[]) => void>();
    render(<Controlled initial={['action', 'drama']} onValueChange={onValueChange} />);

    const remove = document.querySelectorAll('[data-slot="token-input-token-remove"]')[0];
    if (!(remove instanceof HTMLElement)) throw new Error('no remove control');
    await user.click(remove);

    expect(onValueChange).toHaveBeenLastCalledWith(['drama']);
  });

  it('titles each remove control "Remove <label>", or with the caller’s removeLabel', () => {
    const { unmount } = render(<Controlled initial={['action']} />);
    expect(document.querySelector('[data-slot="token-input-token-remove"]')).toHaveAttribute(
      'title',
      'Remove action',
    );
    unmount();

    render(<Controlled initial={['action']} removeLabel={(label) => `Quitar ${label}`} />);
    expect(document.querySelector('[data-slot="token-input-token-remove"]')).toHaveAttribute(
      'title',
      'Quitar action',
    );
  });

  it('does not commit on Enter while an input method is composing', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(next: readonly string[]) => void>();
    render(<Controlled onValueChange={onValueChange} />);

    await user.click(editor());
    await user.keyboard('shoujo');
    fireEvent.compositionStart(editor());
    fireEvent.keyDown(editor(), { key: 'Enter', isComposing: true, keyCode: 229 });

    expect(onValueChange).not.toHaveBeenCalled();
    expect(chips()).toEqual([]);
    expect(editor()).toHaveTextContent('shoujo');

    // Once the composition ends, Enter commits as usual.
    fireEvent.compositionEnd(editor());
    await user.keyboard('{Enter}');
    expect(onValueChange).toHaveBeenLastCalledWith(['shoujo']);
  });
});
