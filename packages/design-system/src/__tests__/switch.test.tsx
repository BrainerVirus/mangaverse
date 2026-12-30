import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Switch } from '../components/ui/switch.js';

describe('Switch', () => {
  it('paints the off track with a token that clears the 3:1 non-text floor', () => {
    render(<Switch aria-label="Motion" checked={false} onCheckedChange={() => {}} />);

    const control = screen.getByRole('switch', { name: 'Motion' });
    expect(control).toHaveAttribute('aria-checked', 'false');
    // The off fill is the quiet trough; the theme's control edge (pinned at 3:1 against
    // `--muted` by the theme contrast suite) carries the boundary.
    expect(control).toHaveClass('bg-muted', 'edge');
    expect(control).not.toHaveClass('border-ring');
    expect(control).not.toHaveClass('bg-input');
    const thumb = control.querySelector('[data-slot="switch-thumb"]');
    expect(thumb).toHaveClass('bg-surface', 'border-edge', 'shadow-sm');
  });

  it('keeps a visible rim and uses on-primary ink for the checked thumb', () => {
    render(<Switch aria-label="Motion" checked onCheckedChange={() => {}} />);

    const control = screen.getByRole('switch', { name: 'Motion' });
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(control).toHaveClass('bg-primary', 'edge');
    const thumb = control.querySelector('[data-slot="switch-thumb"]');
    expect(thumb).toHaveClass('bg-primary-foreground', 'border-edge');
    expect(thumb).not.toHaveClass('shadow-sm');
    // The thumb slides between ends; reduced motion shows the end state at once.
    expect(thumb).toHaveClass('motion-reduce:transition-none');
  });

  it('gives a coarse pointer a 44px target without changing the drawn track', () => {
    render(<Switch aria-label="Motion" checked={false} onCheckedChange={() => {}} />);

    const control = screen.getByRole('switch', { name: 'Motion' });
    // The inside is drawn 40x20 for every pointer; the theme's edge sits outside it.
    expect(control).toHaveClass('box-content', 'h-5', 'w-10');
    // Coarse: an invisible `after` layer against the 40x20 padding box: 4px across (48 wide,
    // covering the theme edge outside the box up to 4px; Hanko Pop's 3px track is 46 wide) and
    // 12px down (44 tall). 2px across left a dead rim on the Hanko track (44 < 46); the old
    // 10px vertical inset measured 40px tall.
    expect(control).toHaveClass(
      'relative',
      'pointer-coarse:after:absolute',
      'pointer-coarse:after:-inset-x-1',
      'pointer-coarse:after:-inset-y-3',
    );
    expect(control).not.toHaveClass('pointer-coarse:after:-inset-y-2.5');
    expect(control).not.toHaveClass('pointer-coarse:after:-inset-x-0.5');
    // Fine: no layer at all, so the target is the drawn track and nothing nearby is covered.
    expect(control.className).not.toMatch(/(?:^|\s)after:/);
    // The layer only enlarges the target; it never stretches the track with a min size.
    expect(control.className).not.toMatch(/pointer-coarse:min-[hw]-/);
  });

  it('squashes the thumb 2px on press with the m1 press timing, and only while enabled', () => {
    render(<Switch aria-label="Motion" checked={false} onCheckedChange={() => {}} />);

    const control = screen.getByRole('switch', { name: 'Motion' });
    expect(control).toHaveClass('group');
    const thumb = control.querySelector('[data-slot="switch-thumb"]');
    // 20px thumb x .9 = 18px: the 2px squash, a transform, so the track never reflows. The
    // press is ONE condition on the ONE group (the track): active and not disabled in any form.
    const pressed = 'group-[:active:not(:disabled,[aria-disabled=true],[data-disabled])]';
    expect(thumb).toHaveClass(
      'transition-transform',
      'duration-standard',
      'ease-stamp',
      `motion-safe:${pressed}:scale-x-90`,
      `motion-safe:${pressed}:duration-press`,
      `motion-safe:${pressed}:ease-linear`,
    );
    // Regression guard: two stacked group variants (`group-enabled:group-active:`) compile to
    // two nested `.group` ancestors, which the switch (one group) never has.
    const classes = thumb?.className.split(/\s+/) ?? [];
    expect(classes.filter((name) => (name.match(/(?:^|:)group-/g)?.length ?? 0) > 1)).toEqual([]);
    // Reduced motion (OS or in-app): the squash is behind `motion-safe:` and the slide snaps.
    expect(thumb).toHaveClass('motion-reduce:transition-none');
    expect(classes.filter((name) => name.includes('scale-x-90'))).toEqual([
      `motion-safe:${pressed}:scale-x-90`,
    ]);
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
