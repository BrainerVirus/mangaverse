import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { Meter } from '../components/ui/meter.js';
import { Progress } from '../components/ui/progress.js';

const STATE_ATTRIBUTES = ['data-indeterminate', 'data-progressing', 'data-complete'] as const;

function parts(container: HTMLElement, prefix: 'progress' | 'meter'): HTMLElement[] {
  return [
    prefix,
    `${prefix}-label`,
    `${prefix}-value`,
    `${prefix}-track`,
    `${prefix}-indicator`,
  ].map((slot) => {
    const part = container.querySelector<HTMLElement>(`[data-slot="${slot}"]`);
    if (part === null) throw new Error(`missing part ${slot}`);
    return part;
  });
}

function onlyState(element: HTMLElement): string[] {
  return STATE_ATTRIBUTES.filter((attribute) => element.hasAttribute(attribute));
}

describe('Progress', () => {
  it('is a progressbar named by its label, reading its value, with the indicator as wide as the value', () => {
    const { container } = render(<Progress value={40} label="Downloading chapter 12" showValue />);
    const bar = screen.getByRole('progressbar', { name: 'Downloading chapter 12' });
    expect(bar).toHaveAttribute('aria-valuenow', '40');
    expect(bar).toHaveAttribute('aria-valuemin', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '100');
    expect(bar.style.getPropertyValue('--progress-value')).toBe('40%');

    const indicator = container.querySelector<HTMLElement>('[data-slot="progress-indicator"]');
    expect(indicator?.style.width).toBe('40%');
    expect(container.querySelector('[data-slot="progress-value"]')).toHaveTextContent('40%');
  });

  it('puts data-progressing on every part below max and data-complete on every part at max', () => {
    const { container, rerender } = render(
      <Progress value={3} max={12} label="Copying" showValue />,
    );
    for (const part of parts(container, 'progress'))
      expect(onlyState(part)).toEqual(['data-progressing']);

    rerender(<Progress value={12} max={12} label="Copying" showValue />);
    for (const part of parts(container, 'progress'))
      expect(onlyState(part)).toEqual(['data-complete']);
    expect(
      container.querySelector<HTMLElement>('[data-slot="progress-indicator"]')?.style.width,
    ).toBe('100%');
  });

  it('renders null as indeterminate: no aria-valuenow, no width, no --progress-value, data-indeterminate everywhere', () => {
    const { container } = render(<Progress value={null} label="Checking sources" showValue />);
    const bar = screen.getByRole('progressbar', { name: 'Checking sources' });
    expect(bar).not.toHaveAttribute('aria-valuenow');
    expect(bar.style.getPropertyValue('--progress-value')).toBe('');
    for (const part of parts(container, 'progress'))
      expect(onlyState(part)).toEqual(['data-indeterminate']);

    const indicator = container.querySelector<HTMLElement>('[data-slot="progress-indicator"]');
    expect(indicator?.style.width).toBe('');
    // The indeterminate look is drawn by classes keyed on the state attribute, not inline width.
    expect(indicator?.className).toContain('data-indeterminate:w-full');
  });

  it('clamps a value above max and reads a custom value label', () => {
    render(
      <Progress
        value={30}
        max={12}
        aria-label="Chapters read"
        getValueLabel={(value, details) => `${value ?? 0} of ${details.max} chapters`}
      />,
    );
    const bar = screen.getByRole('progressbar', { name: 'Chapters read' });
    expect(bar).toHaveAttribute('aria-valuenow', '12');
    expect(bar).toHaveAttribute('aria-valuetext', '30 of 12 chapters');
  });

  it('uses the size scale for track thickness', () => {
    const { container, rerender } = render(<Progress value={10} aria-label="Shelf" size="sm" />);
    const track = () => container.querySelector('[data-slot="progress-track"]');
    expect(track()).toHaveClass('h-1');
    rerender(<Progress value={10} aria-label="Shelf" />);
    expect(track()).toHaveClass('h-2');
  });

  it('draws xs as a 4px badge-radius track on the muted trough with the progress fill, named by aria-label', () => {
    const { container } = render(<Progress value={40} size="xs" aria-label="Chapters read" />);
    expect(screen.getByRole('progressbar', { name: 'Chapters read' })).toHaveAttribute(
      'aria-valuenow',
      '40',
    );
    expect(container.querySelector('[data-slot="progress-track"]')).toHaveClass(
      'h-1',
      'rounded-badge',
      'bg-muted',
    );
    const indicator = container.querySelector('[data-slot="progress-indicator"]');
    // `--progress-fill` is the primary the theme layer walks to 3:1 on `--muted`.
    expect(indicator).toHaveClass('rounded-badge', 'bg-progress-fill');
    expect(indicator).not.toHaveClass('bg-primary');
    // No header: the visible label and value belong to the bigger sizes.
    expect(container.querySelector('[data-slot="progress-label"]')).toBeNull();
  });

  it('paints the ink tone with the foreground fill', () => {
    const { container } = render(
      <Progress value={40} size="xs" tone="ink" aria-label="Chapters read" />,
    );
    const indicator = container.querySelector('[data-slot="progress-indicator"]');
    expect(indicator).toHaveClass('bg-foreground');
    expect(indicator).not.toHaveClass('bg-progress-fill');
  });

  it('paints every size with the same contrast-safe fill on the muted track', () => {
    for (const size of ['sm', 'md'] as const) {
      const { container, unmount } = render(<Progress value={40} size={size} aria-label="Bar" />);
      expect(container.querySelector('[data-slot="progress-track"]')).toHaveClass('bg-muted');
      expect(container.querySelector('[data-slot="progress-indicator"]')).toHaveClass(
        'bg-progress-fill',
      );
      unmount();
    }
  });

  it('requires an accessible name on xs by type', () => {
    // @ts-expect-error -- xs has no visible label, so it must carry aria-label or aria-labelledby.
    render(<Progress value={40} size="xs" />);
    // @ts-expect-error -- xs has no header for a visible label.
    render(<Progress value={40} size="xs" aria-label="Read" label="Read" />);
    // The type errors above are the assertion (typecheck covers this file); both still render.
    expect(screen.getAllByRole('progressbar')).toHaveLength(2);
  });
});

describe('Meter', () => {
  it('is a meter named by its label, with --meter-value and the indicator width from the value', () => {
    const { container } = render(
      <Meter
        value={120}
        max={250}
        label="Cache"
        showValue
        format={{ style: 'unit', unit: 'megabyte' }}
      />,
    );
    const meter = screen.getByRole('meter', { name: 'Cache' });
    expect(meter).toHaveAttribute('aria-valuenow', '120');
    expect(meter.style.getPropertyValue('--meter-value')).toBe('48%');
    expect(container.querySelector<HTMLElement>('[data-slot="meter-indicator"]')?.style.width).toBe(
      '48%',
    );
    expect(container.querySelector('[data-slot="meter-value"]')).toHaveTextContent('120 MB');
  });

  it('carries no progress state attributes on any part, even full', () => {
    const { container } = render(<Meter value={100} label="Storage" showValue />);
    for (const part of parts(container, 'meter')) expect(onlyState(part)).toEqual([]);
  });

  it('clamps the fill outside the range and follows a new value', () => {
    const { container, rerender } = render(<Meter value={140} aria-label="Quota" />);
    const indicator = () => container.querySelector<HTMLElement>('[data-slot="meter-indicator"]');
    expect(indicator()?.style.width).toBe('100%');
    rerender(<Meter value={25} aria-label="Quota" />);
    expect(indicator()?.style.width).toBe('25%');
    expect(screen.getByRole('meter', { name: 'Quota' })).toHaveAttribute('aria-valuenow', '25');
  });
});
