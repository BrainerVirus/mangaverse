import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { OTPInput } from '../components/ui/otp-input.js';
import { setInAppReducedMotionPreference } from '../motion/index.js';

function slots(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-slot="otp-input-slot"]')];
}

function shown(container: HTMLElement): string {
  return slots(container)
    .map((slot) => slot.textContent)
    .join('');
}

describe('OTPInput', () => {
  it('renders one native input asking for a one-time code, with a slot per character', () => {
    const { container } = render(<OTPInput aria-label="Sign-in code" />);

    const inputs = container.querySelectorAll('input');
    expect(inputs).toHaveLength(1);
    const input = screen.getByRole('textbox', { name: 'Sign-in code' });
    expect(input).toHaveAttribute('autocomplete', 'one-time-code');
    expect(input).toHaveAttribute('inputmode', 'numeric');
    expect(input).toHaveAttribute('maxlength', '6');
    expect(slots(container)).toHaveLength(6);
    // Container-query sized: the six slots share the field width equally in one row,
    // capped in height, so they never wrap on a narrow card.
    for (const slot of slots(container)) {
      expect(slot).toHaveClass('aspect-5/6', 'max-h-16', 'min-w-0', '@xs:text-xl', '@sm:text-2xl');
      expect(slot).not.toHaveClass('size-10', 'shrink-0');
    }
    const root = container.querySelector('[data-slot="otp-input"]');
    expect(root).toHaveClass(
      '@container',
      'w-full',
      'text-base',
      'gap-1',
      '@xs:gap-1.5',
      '@sm:gap-2',
    );
    expect(root).not.toHaveClass('flex-wrap');
    expect(container.querySelector('[data-slot="otp-input-group"]')).toHaveClass(
      'grid',
      'flex-1',
      'grid-flow-col',
      'auto-cols-fr',
    );
  });

  it('draws each slot with the shared field surface, not the quiet hairline', () => {
    const { container } = render(<OTPInput aria-label="Sign-in code" />);

    for (const slot of slots(container)) {
      expect(slot).toHaveClass(
        'edge',
        'bg-surface',
        'rounded-control',
        'data-active:ring-2',
        'data-active:ring-ring',
        'data-disabled:opacity-50',
      );
      expect(slot).not.toHaveClass('border-border', 'bg-background', 'border-destructive');
    }
  });

  it('fills every slot from a pasted code with a dash and commits once', async () => {
    const user = userEvent.setup();
    const onValueCommit = vi.fn<(value: string) => void>();
    const { container } = render(
      <OTPInput aria-label="Sign-in code" groupSize={3} onValueCommit={onValueCommit} />,
    );
    const input = screen.getByRole('textbox', { name: 'Sign-in code' });

    await user.click(input);
    await user.paste('123-456');

    expect(input).toHaveValue('123456');
    expect(shown(container)).toBe('123456');
    expect(container.querySelector('[data-slot="otp-input"]')).toHaveAttribute('data-complete');
    expect(onValueCommit).toHaveBeenCalledTimes(1);
    expect(onValueCommit).toHaveBeenCalledWith('123456');
    expect(container.querySelectorAll('[data-slot="otp-input-separator"]')).toHaveLength(1);
  });

  it('never commits a partial code and drops characters the pattern rejects', async () => {
    const user = userEvent.setup();
    const onValueCommit = vi.fn<(value: string) => void>();
    const onValueChange = vi.fn<(value: string) => void>();
    const { container } = render(
      <OTPInput
        aria-label="Sign-in code"
        onValueChange={onValueChange}
        onValueCommit={onValueCommit}
      />,
    );
    const input = screen.getByRole('textbox', { name: 'Sign-in code' });

    await user.type(input, '1a2b3');

    expect(input).toHaveValue('123');
    expect(onValueChange).toHaveBeenLastCalledWith('123');
    expect(onValueCommit).not.toHaveBeenCalled();
    expect(slots(container).filter((slot) => slot.hasAttribute('data-filled'))).toHaveLength(3);
    expect(container.querySelector('[data-slot="otp-input"]')).not.toHaveAttribute('data-complete');
  });

  it('blocks a form submit while the code is partial', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<(event: SubmitEvent) => void>((event) => event.preventDefault());
    render(
      <form
        onSubmit={(event) => {
          onSubmit(event.nativeEvent);
        }}
      >
        <OTPInput aria-label="Sign-in code" name="code" required />
        <button type="submit">Verify</button>
      </form>,
    );
    const input = screen.getByRole('textbox', { name: 'Sign-in code' });

    await user.type(input, '123');
    expect(input).not.toHaveValue('123456');
    expect(input).toBeInvalid();
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('marks the active slot with a fake caret and moves it with the arrow keys and Backspace', async () => {
    const user = userEvent.setup();
    const { container } = render(<OTPInput aria-label="Sign-in code" />);
    const input = screen.getByRole('textbox', { name: 'Sign-in code' });

    await user.click(input);
    expect(slots(container)[0]).toHaveAttribute('data-active');
    expect(slots(container)[0]).toHaveAttribute('data-fake-caret');
    expect(slots(container)[0]).toHaveClass('data-fake-caret:after:animate-blink');

    await user.keyboard('1234');
    expect(slots(container)[4]).toHaveAttribute('data-fake-caret');

    await user.keyboard('{ArrowLeft}');
    expect(slots(container)[3]).toHaveAttribute('data-active');
    expect(slots(container)[3]).not.toHaveAttribute('data-fake-caret');
    await user.keyboard('9');
    expect(input).toHaveValue('1239');

    await user.keyboard('{End}{Backspace}');
    expect(input).toHaveValue('123');
    expect(slots(container)[3]).toHaveAttribute('data-fake-caret');
  });

  it('marks a rejected code invalid on the input and the slots', () => {
    const { container } = render(
      <OTPInput aria-label="Sign-in code" invalid aria-describedby="code-error" />,
    );
    const input = screen.getByRole('textbox', { name: 'Sign-in code' });

    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'code-error');
    for (const slot of slots(container)) {
      expect(slot).toHaveClass('border-destructive');
      // A rejected slot carries only destructive state styles, never the normal filled/active/
      // complete colours (the two same-specificity utilities would otherwise resolve by CSS order).
      expect(slot).toHaveClass('data-filled:border-destructive');
      expect(slot).toHaveClass('data-active:border-destructive');
      expect(slot).toHaveClass('group-data-complete/otp:border-destructive');
      expect(slot).not.toHaveClass('data-filled:border-muted-foreground');
      expect(slot).not.toHaveClass('text-foreground');
    }
  });

  it('drops the caret blink when the in-app reduced motion preference is on', () => {
    setInAppReducedMotionPreference(true);
    try {
      const { container } = render(<OTPInput aria-label="Sign-in code" />);
      expect(slots(container)[0]).not.toHaveClass('data-fake-caret:after:animate-blink');
      expect(slots(container)[0]).toHaveClass('motion-reduce:transition-none');
    } finally {
      setInAppReducedMotionPreference(false);
    }
  });
});
