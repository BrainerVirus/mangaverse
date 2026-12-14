import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { ToggleGroup, ToggleGroupItem } from '../components/ui/toggle-group.js';

function Harness({ initial = 'single' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <ToggleGroup label="Page layout" value={value} onChange={setValue}>
      <ToggleGroupItem value="single">Single</ToggleGroupItem>
      <ToggleGroupItem value="double">Double</ToggleGroupItem>
      <ToggleGroupItem value="scroll" disabled>
        Scroll
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

describe('ToggleGroup', () => {
  it('renders a named group with exactly one pressed item', () => {
    render(<Harness />);

    expect(screen.getByRole('group', { name: 'Page layout' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Single' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Double' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('changes the pressed item on click and on Space', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Double' }));
    expect(screen.getByRole('button', { name: 'Double' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Single' })).toHaveAttribute('aria-pressed', 'false');

    screen.getByRole('button', { name: 'Single' }).focus();
    await user.keyboard(' ');
    expect(screen.getByRole('button', { name: 'Single' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Single' })).toHaveFocus();

    screen.getByRole('button', { name: 'Double' }).focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Double' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Double' })).toHaveFocus();
  });

  it('does not fire a change when the pressed item is pressed again', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: string) => void>();
    render(
      <ToggleGroup label="Page layout" value="single" onChange={onChange}>
        <ToggleGroupItem value="single">Single</ToggleGroupItem>
        <ToggleGroupItem value="double">Double</ToggleGroupItem>
      </ToggleGroup>,
    );

    await user.click(screen.getByRole('button', { name: 'Single' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Single' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps one tab stop and moves focus with the arrow keys before pressing', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.tab();
    expect(screen.getByRole('button', { name: 'Single' })).toHaveFocus();

    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('button', { name: 'Double' })).toHaveFocus();
    // Arrow keys move focus, they do not choose.
    expect(screen.getByRole('button', { name: 'Single' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('does not press a disabled item and keeps it focusable in the group', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const disabled = screen.getByRole('button', { name: 'Scroll' });
    expect(disabled).toHaveAttribute('aria-disabled', 'true');
    await user.click(disabled);
    expect(disabled).toHaveAttribute('aria-pressed', 'false');
    disabled.focus();
    expect(disabled).toHaveFocus();
  });

  it('Given the stage tone, When rendered, Then items paint in stage ink with an inverted pressed choice', () => {
    render(
      <ToggleGroup label="Reading mode" value="single" onChange={vi.fn<(value: string) => void>()}>
        <ToggleGroupItem value="single" size="sm" tone="stage">
          Single
        </ToggleGroupItem>
        <ToggleGroupItem value="double" size="sm" tone="stage">
          Double
        </ToggleGroupItem>
      </ToggleGroup>,
    );

    const single = screen.getByRole('button', { name: 'Single' });
    expect(single).toHaveClass('text-stage-foreground', 'bg-glass-plate');
    expect(single.className).toContain('data-[pressed]:bg-stage-selected');
    expect(single).not.toHaveClass('bg-primary');
  });

  it('calls onChange only with a concrete value', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: string) => void>();
    render(
      <ToggleGroup label="Page layout" value="single" onChange={onChange}>
        <ToggleGroupItem value="single">Single</ToggleGroupItem>
        <ToggleGroupItem value="double">Double</ToggleGroupItem>
      </ToggleGroup>,
    );

    await user.click(screen.getByRole('button', { name: 'Double' }));
    expect(onChange).toHaveBeenCalledWith('double');
  });
});
