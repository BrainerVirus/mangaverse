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
    expect(control.querySelector('[data-slot="switch-thumb"]')).toHaveClass(
      'bg-primary-foreground',
    );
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
