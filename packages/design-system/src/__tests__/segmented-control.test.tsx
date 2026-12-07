import { describe, expect, it, vi, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SegmentedControl } from '../components/segmented-control.js';

const options = [
  { value: 'grid', label: 'Grid' },
  { value: 'list', label: 'List' },
  { value: 'compact', label: 'Compact' },
] as const;

describe('SegmentedControl', () => {
  afterEach(() => {
    cleanup();
  });

  it('marks the active option pressed inside a labelled group', () => {
    render(
      <SegmentedControl
        label="Library layout"
        value="list"
        options={options}
        onChange={vi.fn<(value: string) => void>()}
      />,
    );

    const group = screen.getByRole('group', { name: 'Library layout' });
    expect(group).toBeVisible();
    expect(group).toHaveClass('rounded-badge');
    expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Grid' })).toHaveAttribute('aria-pressed', 'false');

    // The pressed option is a raised neutral pill; coral stays reserved for primary actions.
    const selected = screen.getByRole('button', { name: 'List' });
    expect(selected).toHaveClass('bg-surface-raised', 'text-foreground', 'shadow-sm');
    expect(selected).not.toHaveClass('bg-primary');
    const unselected = screen.getByRole('button', { name: 'Grid' });
    expect(unselected).not.toHaveClass('bg-surface-raised');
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

    await user.click(screen.getByRole('button', { name: 'Compact' }));
    expect(onChange).toHaveBeenCalledWith('compact');
  });

  it('disables every option together', () => {
    render(
      <SegmentedControl
        label="Library layout"
        value="grid"
        options={options}
        onChange={vi.fn<(value: string) => void>()}
        disabled
      />,
    );

    for (const option of options) {
      expect(screen.getByRole('button', { name: option.label })).toBeDisabled();
    }
  });
});
