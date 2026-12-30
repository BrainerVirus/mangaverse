import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Slider } from '../components/ui/slider.js';

describe('Slider', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('Given a label and formatter, Then the slider has a name, range and readable value', () => {
    const { rerender } = render(
      <Slider
        id="gap"
        label="Strip gap"
        value={4}
        min={2}
        max={26}
        format={(value) => `${value}px`}
      />,
    );

    const slider = screen.getByRole('slider', { name: 'Strip gap' });
    expect(document.getElementById('gap')).toContainElement(slider);
    expect(slider).toHaveAttribute('min', '2');
    expect(slider).toHaveAttribute('max', '26');
    expect(slider).toHaveValue('4');
    expect(slider).toHaveAttribute('aria-valuetext', '4px');
    expect(screen.getByText('4px')).toBeVisible();

    rerender(
      <Slider label="Strip gap" value={8} min={2} max={26} format={(value) => `${value}px`} />,
    );
    expect(slider).toHaveAttribute('aria-valuetext', '8px');
    expect(screen.getByText('8px')).toBeVisible();
  });

  it('Given a value text override, Then it is the visible and accessible value', () => {
    const { rerender } = render(
      <Slider
        label="Contrast"
        value={4.5}
        format={(value) => `${value}:1`}
        valueText="4.5:1 · Pass"
      />,
    );

    const slider = screen.getByRole('slider', { name: 'Contrast' });
    expect(slider).toHaveAttribute('aria-valuetext', '4.5:1 · Pass');
    expect(screen.getByText('4.5:1 · Pass')).toBeVisible();

    rerender(
      <Slider label="Contrast" value={3} format={(value) => `${value}:1`} valueText="3:1 · Fail" />,
    );
    expect(slider).toHaveAttribute('aria-valuetext', '3:1 · Fail');
    expect(screen.getByText('3:1 · Fail')).toBeVisible();
  });

  it('Given a slider label, When clicked or tabbed to, Then its slider receives focus', async () => {
    const user = userEvent.setup();
    render(<Slider label="Strip gap" defaultValue={4} />);

    const slider = screen.getByRole('slider', { name: 'Strip gap' });
    await user.tab();
    expect(slider).toHaveFocus();
    await user.tab();
    expect(slider).not.toHaveFocus();
    await user.click(screen.getByText('Strip gap'));
    expect(slider).toHaveFocus();
  });

  it('Given a stepped range, When using the keyboard, Then arrows, page keys and bounds update it', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: number) => void>();
    render(
      <Slider
        label="Scale"
        defaultValue={50}
        min={10}
        max={90}
        step={2}
        onValueChange={onValueChange}
      />,
    );
    await user.tab();

    await user.keyboard(
      '{ArrowRight}{ArrowUp}{ArrowLeft}{ArrowDown}{PageUp}{PageDown}{Home}{End}{ArrowRight}',
    );

    expect(onValueChange.mock.calls).toEqual([[52], [54], [52], [50], [70], [50], [10], [90]]);
    expect(screen.getByRole('slider', { name: 'Scale' })).toHaveValue('90');
  });

  it('Given a disabled slider, When tabbing, pressing keys or clicking, Then it stays unchanged and unfocused', async () => {
    const onValueChange = vi.fn<(value: number) => void>();
    const user = userEvent.setup();
    const { container } = render(
      <Slider label="Strip gap" defaultValue={4} disabled onValueChange={onValueChange} />,
    );

    const slider = screen.getByRole('slider', { name: 'Strip gap' });
    expect(slider).toBeDisabled();
    await user.tab();
    await user.click(screen.getByText('Strip gap'));
    fireEvent.pointerDown(container.querySelector('.slider-track')!, {
      button: 0,
      clientX: 40,
    });
    fireEvent.keyDown(slider, { key: 'End' });
    expect(slider).not.toHaveFocus();
    expect(onValueChange).not.toHaveBeenCalled();
    expect(slider).toHaveValue('4');
  });

  it('Given tone="stage", Then the track, fill and thumb use stage tokens only', () => {
    const { container } = render(
      <Slider
        label="Strip gap"
        defaultValue={8}
        tone="stage"
        valueTone="stage"
        format={(value) => `${value}px`}
      />,
    );
    const track = container.querySelector('.slider-track')!;
    expect(track).toHaveClass('slider-track-stage');
    expect(track.querySelector('[data-slot="slider-indicator"]')).toHaveClass(
      'bg-stage-foreground',
    );
    expect(track.querySelector('[data-slot="slider-thumb"]')).toHaveClass(
      'bg-stage-selected',
      'has-focus-visible:outline-stage-foreground',
    );
    expect(track.innerHTML).not.toMatch(/bg-primary|outline-ring|bg-foreground/);
  });

  it('Given reduced motion, When the track is pressed, Then the value and readout change immediately', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
        addEventListener: () => {},
        removeEventListener: () => {},
      })),
    );
    const onValueChange = vi.fn<(value: number) => void>();
    const { container } = render(
      <Slider
        label="Strip gap"
        defaultValue={4}
        format={(value) => `${value}px`}
        onValueChange={onValueChange}
      />,
    );
    const track = container.querySelector('.slider-track')!;
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 6));
    fireEvent.pointerDown(track, {
      button: 0,
      clientX: 100,
      clientY: 3,
      pointerId: 1,
      pointerType: 'mouse',
    });
    fireEvent.pointerUp(track, {
      button: 0,
      clientX: 100,
      clientY: 3,
      pointerId: 1,
      pointerType: 'mouse',
    });

    const slider = screen.getByRole('slider', { name: 'Strip gap' });
    expect(slider).toHaveFocus();
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith(50);
    expect(slider).toHaveAttribute('aria-valuetext', '50px');
    expect(screen.getByText('50px')).toBeVisible();
  });

  it('Given a press the browser takes to scroll, Then the handler from the press puts the value back', () => {
    const undone: number[] = [];
    const changed = vi.fn<(value: number) => void>();
    const slider = (value: number) => (
      <Slider
        label="Hue"
        value={value}
        onValueChange={changed}
        onValueCancel={() => undone.push(value)}
      />
    );
    const { container, rerender } = render(slider(40));
    const control = container.querySelector('[data-slot="slider-control"]')!;
    const finger = { pointerId: 1, pointerType: 'touch', button: 0, isPrimary: true, clientX: 5 };
    fireEvent.pointerDown(control, finger);
    // The press moved the value before the browser knew it was a scroll.
    rerender(slider(90));
    changed.mockClear();
    fireEvent.pointerCancel(control, finger);
    expect(undone).toEqual([40]);
    expect(changed).not.toHaveBeenCalled();
  });
});
