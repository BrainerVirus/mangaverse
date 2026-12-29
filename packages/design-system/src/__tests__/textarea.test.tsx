import type * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Label } from '../components/ui/label.js';
import { Textarea } from '../components/ui/textarea.js';

describe('Textarea', () => {
  it('stays a native textarea named by its label, with native attributes passed through', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(event: React.ChangeEvent<HTMLTextAreaElement>) => void>();
    render(
      <>
        <Label htmlFor="notes">Notes</Label>
        <Textarea
          id="notes"
          name="notes"
          rows={4}
          maxLength={20}
          placeholder="Add a note"
          onChange={onChange}
        />
      </>,
    );
    const field = screen.getByRole('textbox', { name: 'Notes' });
    expect(field.tagName).toBe('TEXTAREA');
    expect(field).toHaveAttribute('data-slot', 'textarea');
    expect(field).toHaveAttribute('rows', '4');
    expect(field).toHaveAttribute('maxlength', '20');
    expect(field).toHaveAttribute('placeholder', 'Add a note');

    await user.type(field, 'one{Enter}two');
    expect(field).toHaveValue('one\ntwo');
    expect(onChange).toHaveBeenCalled();
    expect(field).toHaveAttribute('data-filled');
  });

  it('bounds auto-resize growth with the min and max height tokens and drops the grip', () => {
    const { rerender } = render(<Textarea aria-label="Bio" />);
    const field = screen.getByRole('textbox', { name: 'Bio' });
    expect(field).toHaveClass('min-h-20', 'max-h-60', 'resize-y');

    rerender(<Textarea aria-label="Bio" autoResize />);
    expect(field).toHaveClass('min-h-20', 'max-h-60', 'resize-none');
    expect(field).not.toHaveClass('resize-y');
  });

  it('draws the mono variant for JSON: code type, a taller floor, and no spellcheck or autocorrect', () => {
    const { rerender } = render(<Textarea aria-label="Manifest" variant="mono" />);
    const field = screen.getByRole('textbox', { name: 'Manifest' });
    expect(field).toHaveClass(
      'type-code',
      'max-md:text-base',
      'pointer-coarse:text-base',
      'min-h-48',
      'max-h-60',
      'edge',
      'bg-surface',
    );
    expect(field).not.toHaveClass('min-h-20');
    expect(field).not.toHaveClass('text-sm');
    expect(field).toHaveAttribute('spellcheck', 'false');
    expect(field).toHaveAttribute('autocorrect', 'off');
    expect(field).toHaveAttribute('autocapitalize', 'off');

    // A caller can still turn spellcheck back on.
    rerender(<Textarea aria-label="Manifest" variant="mono" spellCheck />);
    expect(field).toHaveAttribute('spellcheck', 'true');

    rerender(<Textarea aria-label="Manifest" />);
    expect(field).toHaveClass('min-h-20', 'text-base', 'md:pointer-fine:text-sm');
    expect(field).not.toHaveAttribute('spellcheck');
  });

  it('runs onSubmit on Enter with submitShortcut="enter"; Shift+Enter adds a line', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<(value: string) => void>();
    render(<Textarea aria-label="Message" submitShortcut="enter" onSubmit={onSubmit} />);
    const field = screen.getByRole('textbox', { name: 'Message' });

    await user.type(field, 'hi{Shift>}{Enter}{/Shift}there');
    expect(field).toHaveValue('hi\nthere');
    expect(onSubmit).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toBe('hi\nthere');
  });

  it('runs onSubmit only on Mod+Enter with submitShortcut="mod+enter"', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<(value: string) => void>();
    render(<Textarea aria-label="Message" submitShortcut="mod+enter" onSubmit={onSubmit} />);
    const field = screen.getByRole('textbox', { name: 'Message' });

    await user.type(field, 'a{Enter}b');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(field).toHaveValue('a\nb');

    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(onSubmit).toHaveBeenCalled();
    expect(onSubmit.mock.calls[0]?.[0]).toBe('a\nb');
  });

  it('never submits or forwards Enter while an input method is composing', () => {
    const onSubmit = vi.fn<(value: string) => void>();
    const onKeyDown = vi.fn<(event: React.KeyboardEvent<HTMLTextAreaElement>) => void>();
    render(
      <Textarea
        aria-label="Message"
        submitShortcut="enter"
        onSubmit={onSubmit}
        onKeyDown={onKeyDown}
        defaultValue="にほん"
      />,
    );
    const field = screen.getByRole('textbox', { name: 'Message' });

    fireEvent.compositionStart(field);
    fireEvent.keyDown(field, { key: 'Enter', code: 'Enter', isComposing: true, keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onKeyDown).not.toHaveBeenCalled();
    fireEvent.compositionEnd(field);

    fireEvent.keyDown(field, { key: 'Enter', code: 'Enter' });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('submits its form from the shortcut when no onSubmit is given', async () => {
    const user = userEvent.setup();
    const onFormSubmit = vi.fn<(event: SubmitEvent) => void>((event) => event.preventDefault());
    const { container } = render(
      <form>
        <Textarea aria-label="Message" name="message" submitShortcut="enter" />
        <button type="submit">Send</button>
      </form>,
    );
    container.querySelector('form')?.addEventListener('submit', onFormSubmit);

    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'ping{Enter}');
    expect(onFormSubmit).toHaveBeenCalledTimes(1);
  });
});
