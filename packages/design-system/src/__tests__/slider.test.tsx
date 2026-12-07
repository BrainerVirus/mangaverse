import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Slider } from '../components/ui/slider.js';

describe('Slider', () => {
  it('Given a value, Then the shared track reports the filled length as a CSS variable', () => {
    render(<Slider aria-label="Volume" value={25} min={0} max={100} onChange={() => {}} />);

    const slider = screen.getByRole('slider');
    expect(slider).toHaveClass('slider-track');
    expect(slider.style.getPropertyValue('--slider-fill')).toBe('25%');
  });

  it('Given a non-default range, Then the fill is the position inside that range', () => {
    render(<Slider aria-label="Zoom" value={0.5} min={0} max={1} step={0.1} onChange={() => {}} />);

    expect(screen.getByRole('slider').style.getPropertyValue('--slider-fill')).toBe('50%');
  });

  it('Given a value outside the range, Then the fill is clamped', () => {
    render(<Slider aria-label="Clamped" value={150} min={0} max={100} onChange={() => {}} />);

    expect(screen.getByRole('slider').style.getPropertyValue('--slider-fill')).toBe('100%');
  });
});

// The contract every consumer relies on (Reader Settings, the reader settings sheet, the theme
// editor): a `<label htmlFor>` names the slider and focuses it, and `id`, `aria-valuetext` and the
// change event belong to the element with role=slider. A behavior-engine swap must keep these.
describe('Slider label and input contract', () => {
  function LabelledSlider(props: {
    readonly disabled?: boolean;
    readonly onChange?: (value: number) => void;
  }) {
    return (
      <div>
        <label htmlFor="strip-gap">Strip gap</label>
        <Slider
          id="strip-gap"
          value={4}
          min={0}
          max={24}
          step={2}
          aria-valuetext="4 px"
          disabled={props.disabled}
          onChange={(event) => props.onChange?.(Number(event.target.value))}
        />
      </div>
    );
  }

  it('Given a label pointing at its id, Then the slider takes that label as its name', () => {
    render(<LabelledSlider />);

    const slider = screen.getByRole('slider', { name: 'Strip gap' });
    expect(slider).toHaveAttribute('id', 'strip-gap');
    expect(slider).toHaveAttribute('aria-valuetext', '4 px');
    expect(slider).toHaveValue('4');
  });

  it('Given a label, When the label is clicked, Then the slider takes focus', async () => {
    render(<LabelledSlider />);

    await userEvent.click(screen.getByText('Strip gap'));

    expect(screen.getByRole('slider', { name: 'Strip gap' })).toHaveFocus();
  });

  it('When the value changes, Then onChange reads the new value from event.target', () => {
    const onChange = vi.fn<(value: number) => void>();
    render(<LabelledSlider onChange={onChange} />);

    fireEvent.change(screen.getByRole('slider', { name: 'Strip gap' }), {
      target: { value: '10' },
    });

    expect(onChange).toHaveBeenCalledWith(10);
  });

  it('Given disabled, Then the slider is disabled and a label click does not focus it', async () => {
    render(<LabelledSlider disabled />);

    const slider = screen.getByRole('slider', { name: 'Strip gap' });
    expect(slider).toBeDisabled();
    await userEvent.click(screen.getByText('Strip gap'));
    expect(slider).not.toHaveFocus();
  });
});
