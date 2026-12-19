import { describe, expect, it, vi, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeOption } from '../components/theme-option.js';

describe('ThemeOption', () => {
  afterEach(() => {
    cleanup();
  });

  it('marks the selected tile with the Inner Seal instead of an outer ring', () => {
    render(
      <ThemeOption selected label="Select Warm Paper theme" onSelect={vi.fn<() => void>()}>
        <span>Preview</span>
      </ThemeOption>,
    );

    const button = screen.getByRole('button', { name: 'Select Warm Paper theme' });
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button).toHaveAttribute('data-selected', 'true');
    expect(button).toHaveClass('theme-option-selected', 'focus-visible:ring-offset-2');
    expect(button.className).not.toMatch(/aria-pressed:ring/);
    expect(button.className).not.toContain('ring-offset-2 aria-pressed');
    expect(button.className).not.toMatch(/\bborder-transparent\b/);
    const seal = button.querySelector('[data-selected-check]');
    expect(seal).not.toBeNull();
    expect(seal).toHaveClass('option-seal', 'size-5.5', 'bg-primary');
  });

  it('calls onSelect and keeps an unselected tile unpressed without a seal', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn<() => void>();
    render(
      <ThemeOption selected={false} label="Select Dark theme" onSelect={onSelect}>
        <span>Preview</span>
      </ThemeOption>,
    );

    const button = screen.getByRole('button', { name: 'Select Dark theme' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(button).not.toHaveClass('theme-option-selected');
    expect(button.querySelector('[data-selected-check]')).toBeNull();
    await user.click(button);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('disables the tile and keeps actions outside the button', () => {
    render(
      <ThemeOption
        selected={false}
        disabled
        label="Select Custom theme"
        onSelect={vi.fn<() => void>()}
        actions={<button type="button">Duplicate</button>}
      >
        <span>Preview</span>
      </ThemeOption>,
    );

    const tile = screen.getByRole('button', { name: 'Select Custom theme' });
    expect(tile).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeEnabled();
  });
});
