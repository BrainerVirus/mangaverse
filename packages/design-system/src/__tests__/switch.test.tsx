import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Switch } from '../components/ui/switch.js';

describe('Switch', () => {
  it('paints the off track with a token that clears the 3:1 non-text floor', () => {
    render(<Switch aria-label="Motion" checked={false} onCheckedChange={() => {}} />);

    const control = screen.getByRole('switch', { name: 'Motion' });
    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(control).toHaveClass('bg-muted-foreground');
    expect(control).toHaveClass('border-ring');
    expect(control).not.toHaveClass('bg-input');
  });

  it('keeps a visible rim and uses on-primary ink for the checked thumb', () => {
    render(<Switch aria-label="Motion" checked onCheckedChange={() => {}} />);

    const control = screen.getByRole('switch', { name: 'Motion' });
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(control).toHaveClass('bg-primary');
    expect(control).toHaveClass('border-ring');
    const thumb = control.querySelector('[data-slot="switch-thumb"]');
    expect(thumb).toHaveClass('bg-primary-foreground');
    // The thumb slides between ends; reduced motion shows the end state at once.
    expect(thumb).toHaveClass('motion-reduce:transition-none');
  });

  it('gives a coarse pointer a 44px target without changing the drawn track', () => {
    render(<Switch aria-label="Motion" checked={false} onCheckedChange={() => {}} />);

    const control = screen.getByRole('switch', { name: 'Motion' });
    // Drawn 44x24 for every pointer.
    expect(control).toHaveClass('h-6', 'w-11');
    // Coarse: an invisible `after` layer. It is positioned against the padding box, which the
    // 2px border shrinks to 40x20, so 44x44 needs 2px across and 12px down (measured in
    // Chromium: 44x44). The old 10px inset measured 40px tall.
    expect(control).toHaveClass(
      'relative',
      'pointer-coarse:after:absolute',
      'pointer-coarse:after:-inset-x-0.5',
      'pointer-coarse:after:-inset-y-3',
    );
    expect(control).toHaveClass('border-2');
    expect(control).not.toHaveClass('pointer-coarse:after:-inset-y-2.5');
    // Fine: no layer at all, so the target is the drawn track and nothing nearby is covered.
    expect(control.className).not.toMatch(/(?:^|\s)after:/);
    // The layer only enlarges the target; it never stretches the track with a min size.
    expect(control.className).not.toMatch(/pointer-coarse:min-[hw]-/);
  });

  it('flips the checked state once per click and ignores clicks while disabled', () => {
    const onCheckedChange = vi.fn<(checked: boolean) => void>();
    const { rerender } = render(
      <Switch aria-label="Motion" checked={false} onCheckedChange={onCheckedChange} />,
    );
    const control = screen.getByRole('switch', { name: 'Motion' });

    control.click();
    expect(onCheckedChange).toHaveBeenCalledWith(true);

    rerender(<Switch aria-label="Motion" checked disabled onCheckedChange={onCheckedChange} />);
    onCheckedChange.mockClear();
    control.click();
    expect(onCheckedChange).not.toHaveBeenCalled();
  });

  it('toggles with Space and Enter and keeps focus', async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn<(checked: boolean) => void>();
    const { rerender } = render(
      <Switch aria-label="Motion" checked={false} onCheckedChange={onCheckedChange} />,
    );
    const control = screen.getByRole('switch', { name: 'Motion' });
    control.focus();
    expect(control).toHaveFocus();

    await user.keyboard(' ');
    expect(onCheckedChange).toHaveBeenLastCalledWith(true);

    rerender(<Switch aria-label="Motion" checked onCheckedChange={onCheckedChange} />);
    expect(control).toHaveAttribute('aria-checked', 'true');
    onCheckedChange.mockClear();
    await user.keyboard('{Enter}');
    expect(onCheckedChange).toHaveBeenLastCalledWith(false);
    expect(control).toHaveFocus();
  });
});
